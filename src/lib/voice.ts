/**
 * Hands-free voice I/O for the live voice assistant.
 *
 * LiveMic records one utterance at a time and stops by itself when the user
 * goes quiet (simple voice-activity detection on the microphone level).
 * Speaker plays natural neural speech from the server sentence by sentence,
 * prefetching the next clip, and falls back to the best voice installed in the
 * browser when the free speech quota is used up.
 */
import { api, ApiError } from '../services/api';
import { toSpeech } from './speech';

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

let sharedCtx: AudioContext | null = null;
function audioCtx(): AudioContext {
  if (!sharedCtx) {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedCtx = new C();
  }
  if (sharedCtx.state === 'suspended') void sharedCtx.resume();
  return sharedCtx;
}

/**
 * Call from a click or key press: Safari and Chrome only allow audio to start
 * after a user gesture, so this unlocks playback for the whole voice session.
 */
export function unlockAudio() {
  try {
    const ctx = audioCtx();
    const b = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    /* no Web Audio: device speech still works */
  }
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
}

function rms(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

export const canRecord = () =>
  typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

export class LiveMic {
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stopNow: (() => void) | null = null;

  async open() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = audioCtx();
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.source.connect(this.analyser);
  }

  /** Ends the current recording early and keeps what was said. */
  finish() {
    this.stopNow?.();
  }

  /**
   * Records until the speaker pauses. Resolves with the audio, or null when
   * nobody spoke before `noSpeechMs` or the capture was cancelled. A pause right
   * after the first words ("So… ", "I want to…") gets extra time, since people
   * often stop to think before the rest of the sentence.
   */
  capture(opts: { onLevel?: (v: number) => void; onSpeech?: () => void; signal?: AbortSignal; silenceMs?: number; noSpeechMs?: number; maxMs?: number } = {}): Promise<Blob | null> {
    const { silenceMs = 1100, noSpeechMs = 8000, maxMs = 20000 } = opts;
    return new Promise((resolve, reject) => {
      if (!this.stream || !this.analyser) return reject(new Error('Microphone is not open'));
      const mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
      const rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      const buf = new Float32Array(this.analyser.fftSize);
      const started = performance.now();
      let floor = 0.01;
      let calibrated = 0;
      let spoke = false;
      let firstLoud = 0;
      let lastLoud = 0;
      let cancelled = false;
      let timer = 0;

      const end = (keep: boolean) => {
        clearInterval(timer);
        cancelled = !keep;
        if (rec.state !== 'inactive') rec.stop();
      };
      this.stopNow = () => end(true);
      opts.signal?.addEventListener('abort', () => end(false));

      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        this.stopNow = null;
        opts.onLevel?.(0);
        if (cancelled || !spoke || !chunks.length) return resolve(null);
        resolve(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' }));
      };
      rec.start(250);

      timer = window.setInterval(() => {
        const now = performance.now();
        const level = rms(this.analyser!, buf);
        opts.onLevel?.(Math.min(1, level * 8));
        // Learn the room's noise floor during the first 300 ms.
        if (now - started < 300) {
          floor = (floor * calibrated + level) / (calibrated + 1);
          calibrated++;
          return;
        }
        const threshold = Math.max(0.018, floor * 2.8);
        if (level > threshold) {
          if (!spoke) {
            opts.onSpeech?.();
            firstLoud = now;
          }
          spoke = true;
          lastLoud = now;
        }
        const needed = lastLoud - firstLoud < 1500 ? silenceMs + 600 : silenceMs;
        if (spoke && now - lastLoud > needed) end(true);
        else if (!spoke && now - started > noSpeechMs) end(true);
        else if (now - started > maxMs) end(true);
      }, 50);
    });
  }

  close() {
    this.stopNow?.();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser = null;
    this.source = null;
  }
}

/* ----------------------------------------------------------------- speech out */

export const NATURAL_VOICES = [
  { id: 'hannah', label: 'Hannah (natural)' },
  { id: 'diana', label: 'Diana (natural)' },
  { id: 'autumn', label: 'Autumn (natural)' },
  { id: 'troy', label: 'Troy (natural)' },
  { id: 'daniel', label: 'Daniel (natural)' },
  { id: 'austin', label: 'Austin (natural)' },
  { id: 'device', label: 'This device’s voice' }
] as const;

/** Ranks the browser's installed voices: neural/natural voices first, then known good ones. */
export function bestDeviceVoice(lang: string): SpeechSynthesisVoice | undefined {
  if (!('speechSynthesis' in window)) return undefined;
  const voices = window.speechSynthesis.getVoices();
  const base = lang.slice(0, 2);
  const score = (v: SpeechSynthesisVoice) => {
    let s = 0;
    if (v.lang === lang) s += 40;
    else if (v.lang.startsWith(base)) s += 25;
    else return -1;
    if (/natural|neural|premium|enhanced|siri/i.test(v.name)) s += 50;
    if (/neerja|prabhat|swara|madhur|heera|ravi|kalpana|hemant|veena|rishi|lekha|ava|zoe|samantha|serena|aria|jenny|google uk english female|google us english|google हिन्दी|karen|moira|tessa/i.test(v.name)) s += 20;
    if (!v.localService) s += 5;
    return s;
  };
  return voices.map((v) => [v, score(v)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Splits text into clips of at most `max` characters at sentence or phrase boundaries. */
export function chunkText(text: string, max = 190): string[] {
  const sentences = text.match(/[^.!?।]+[.!?।]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let cur = '';
  const push = (s: string) => {
    if (s.length <= max) return out.push(s);
    let rest = s;
    while (rest.length > max) {
      const cut = Math.max(rest.lastIndexOf(', ', max), rest.lastIndexOf(' ', max));
      const at = cut > max * 0.4 ? cut : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  };
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= max) cur = (cur + ' ' + s).trim();
    else {
      if (cur) push(cur);
      cur = s;
    }
  }
  if (cur) push(cur);
  return out;
}

let naturalBlockedUntil = 0;

export class Speaker {
  private ctrl: AbortController | null = null;
  private levelTimer = 0;
  voice = 'hannah';
  lang = 'en-IN';
  onLevel?: (v: number) => void;
  /** Which engine spoke last: 'natural' or 'device'. */
  engine: 'natural' | 'device' = 'natural';

  stop() {
    this.ctrl?.abort();
    this.ctrl = null;
    clearInterval(this.levelTimer);
    this.onLevel?.(0);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  /** Speaks the text; resolves when finished or stopped. */
  async speak(text: string): Promise<void> {
    this.stop();
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const clips = chunkText(toSpeech(text));
    if (!clips.length) return;
    const useNatural = this.voice !== 'device' && this.lang.startsWith('en') && Date.now() > naturalBlockedUntil;
    if (!useNatural) return this.speakDevice(clips, ctrl);

    const fetchClip = (t: string) => api.speak(t, this.voice, ctrl.signal);
    let next: Promise<Blob> | null = fetchClip(clips[0]);
    for (let i = 0; i < clips.length; i++) {
      if (ctrl.signal.aborted) return;
      let blob: Blob;
      try {
        blob = await next!;
      } catch (e) {
        if (ctrl.signal.aborted) return;
        // Quota used up or voice not enabled on the server: use the device voice for a while.
        if (e instanceof ApiError) naturalBlockedUntil = Date.now() + 10 * 60 * 1000;
        return this.speakDevice(clips.slice(i), ctrl);
      }
      next = i + 1 < clips.length ? fetchClip(clips[i + 1]) : null;
      next?.catch(() => undefined);
      this.engine = 'natural';
      await this.play(blob, ctrl);
    }
  }

  /** Plays a clip through Web Audio (works with Safari's autoplay rules once unlocked) and reports its level. */
  private async play(blob: Blob, ctrl: AbortController): Promise<void> {
    if (ctrl.signal.aborted) return;
    const ctx = audioCtx();
    let buffer: AudioBuffer;
    try {
      buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      return;
    }
    if (ctrl.signal.aborted) return;
    await new Promise<void>((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      const buf = new Float32Array(512);
      this.levelTimer = window.setInterval(() => this.onLevel?.(Math.min(1, rms(analyser, buf) * 6)), 60);
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearInterval(this.levelTimer);
        this.onLevel?.(0);
        try {
          src.stop();
        } catch {
          /* already stopped */
        }
        resolve();
      };
      src.onended = done;
      ctrl.signal.addEventListener('abort', done);
      src.start();
    });
  }

  private speakDevice(clips: string[], ctrl: AbortController): Promise<void> {
    this.engine = 'device';
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window) || ctrl.signal.aborted) return resolve();
      const synth = window.speechSynthesis;
      const voice = bestDeviceVoice(this.lang);
      let pulse = 0;
      this.levelTimer = window.setInterval(() => this.onLevel?.(0.25 + 0.25 * Math.abs(Math.sin((pulse += 0.6)))), 80);
      const finish = () => {
        clearInterval(this.levelTimer);
        this.onLevel?.(0);
        resolve();
      };
      ctrl.signal.addEventListener('abort', finish);
      clips.forEach((c, i) => {
        const u = new SpeechSynthesisUtterance(c);
        u.lang = voice?.lang ?? this.lang;
        if (voice) u.voice = voice;
        u.rate = 1.04;
        u.pitch = 1.02;
        if (i === clips.length - 1) {
          u.onend = finish;
          u.onerror = finish;
        }
        synth.speak(u);
      });
    });
  }
}
