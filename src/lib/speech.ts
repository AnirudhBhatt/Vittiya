/**
 * Browser speech: recognition (voice in) and synthesis (voice out) through the
 * Web Speech API. Runs in Chrome, Edge and Safari with no keys or servers of our own.
 */

/* Minimal typings for the Web Speech recognition API, which TypeScript's DOM lib omits. */
interface RecognitionAlternative { transcript: string }
interface RecognitionResult { isFinal: boolean; 0: RecognitionAlternative }
interface RecognitionEvent { resultIndex: number; results: { length: number; [i: number]: RecognitionResult } }
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => Recognition;

const Ctor = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const canListen = () => typeof window !== 'undefined' && !!Ctor();
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

export const VOICE_LANGS = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'hi-IN', label: 'हिन्दी' }
] as const;

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission was blocked. Allow the microphone for this site in your browser settings.',
  'service-not-allowed': 'Speech recognition is turned off in this browser.',
  'no-speech': 'I did not hear anything. Tap the mic and try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection.'
};

/** Listens for one utterance. Returns a stop function. */
export function listen(opts: {
  lang?: string;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}): () => void {
  const C = Ctor();
  if (!C) {
    opts.onError?.('Voice input needs Chrome, Edge or Safari.');
    opts.onEnd?.();
    return () => undefined;
  }
  const rec = new C();
  rec.lang = opts.lang ?? 'en-IN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    opts.onInterim?.((finalText + interim).trim());
  };
  rec.onerror = (e) => {
    if (e.error !== 'aborted') opts.onError?.(ERRORS[e.error] ?? `Voice input error: ${e.error}`);
  };
  rec.onend = () => {
    if (finalText.trim()) opts.onFinal(finalText.trim());
    opts.onEnd?.();
  };
  try {
    rec.start();
  } catch {
    opts.onError?.('Voice input is already running.');
  }
  return () => rec.stop();
}

/** Turns chat markdown into plain speech: no links, sources list, tables or symbols. */
export function toSpeech(text: string): string {
  return text
    .split(/\n\s*Sources and further reading:/i)[0]
    .replace(/^\s*\|.*\|\s*$/gm, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>]/g, '')
    .replace(/₹\s?/g, '₹')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

let speakingId = 0;

/** Speaks text sentence by sentence (long single utterances get cut off in some browsers). */
export function speak(text: string, opts: { lang?: string; onEnd?: () => void } = {}) {
  if (!canSpeak()) return opts.onEnd?.();
  const synth = window.speechSynthesis;
  synth.cancel();
  const id = ++speakingId;
  const lang = opts.lang ?? 'en-IN';
  const voices = synth.getVoices();
  const voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
  const parts = toSpeech(text).match(/[^.!?।]+[.!?।]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  if (!parts.length) return opts.onEnd?.();
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = 1.03;
    if (i === parts.length - 1) u.onend = () => id === speakingId && opts.onEnd?.();
    synth.speak(u);
  });
}

export function stopSpeaking() {
  speakingId++;
  if (canSpeak()) window.speechSynthesis.cancel();
}
