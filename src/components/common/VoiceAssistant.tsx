import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Keyboard, Mic, MicOff, Send, Sparkles, X, XCircle } from 'lucide-react';
import { api, type AgentStep } from '../../services/api';
import { getSyncCode, logHistory } from '../../lib/sync';
import { runActions, type AppHandlers } from '../../lib/appActions';
import { canListen, listen } from '../../lib/speech';
import { LiveMic, NATURAL_VOICES, Speaker, canRecord, unlockAudio } from '../../lib/voice';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SHORTCUT = IS_MAC ? '⌥V' : 'Alt+V';

type Phase = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'paused';

const PHASE_TEXT: Record<Phase, string> = {
  idle: 'Starting…',
  listening: 'Listening',
  transcribing: 'Got it…',
  thinking: 'Working on it',
  speaking: 'Speaking · tap the orb to interrupt',
  paused: 'Paused · tap the orb to talk'
};

const LANGS = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'hi-IN', label: 'हिन्दी' }
];

const SUGGESTIONS = [
  'Buy 10 shares of Infosys in my paper account',
  'How is my paper trading going?',
  'Open the IPO page',
  'What is happening with crude oil today?',
  'Add Tata Motors to my watchlist',
  'What if the repo rate is cut by 50 basis points?'
];

/** Plain caption text: no markdown, links or URLs. */
const caption = (t: string) =>
  t
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .trim();

const BYE = /^(stop|bye|goodbye|good bye|that'?s all|exit|close|band karo|bas)\b[.!]?$/i;

export const VoiceAssistant: React.FC<{ handlers: AppHandlers }> = ({ handlers }) => {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState('');
  const [answer, setAnswer] = useState('');
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [done, setDone] = useState<{ ok: boolean; text: string }[]>([]);
  const [error, setError] = useState('');
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [voice, setVoice] = useState(() => localStorage.getItem('vittiya_voice_name') || 'hannah');
  const [lang, setLang] = useState(() => localStorage.getItem('vittiya_voice_lang') || 'en-IN');
  const [engine, setEngine] = useState<'natural' | 'device'>('natural');

  const mic = useRef<LiveMic | null>(null);
  const speaker = useRef(new Speaker());
  const session = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const history = useRef<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const useBrowserStt = useRef(!canRecord());
  const listenRef = useRef<(id: number, quiet?: number) => Promise<void>>(async () => undefined);

  useEffect(() => { localStorage.setItem('vittiya_voice_name', voice); speaker.current.voice = voice; }, [voice]);
  useEffect(() => { localStorage.setItem('vittiya_voice_lang', lang); speaker.current.lang = lang; }, [lang]);
  useEffect(() => { speaker.current.onLevel = setLevel; }, []);

  const stopAll = useCallback(() => {
    session.current++;
    abort.current?.abort();
    speaker.current.stop();
    mic.current?.close();
    mic.current = null;
    setLevel(0);
  }, []);

  const close = useCallback(() => {
    stopAll();
    setOpen(false);
    setPhase('idle');
  }, [stopAll]);

  /** One request: think, act on screen, answer aloud, then listen again. */
  const respond = useCallback(
    async (text: string, id: number) => {
      const q = text.trim();
      if (!q || id !== session.current) return;
      if (BYE.test(q)) return close();
      setHeard(q);
      setAnswer('');
      setSteps([]);
      setDone([]);
      setError('');
      setPhase('thinking');
      history.current = [...history.current, { role: 'user' as const, content: q }].slice(-10);
      let reply = '';
      try {
        const r = await api.chat(history.current, getSyncCode(), true);
        if (id !== session.current) return;
        setSteps(r.steps ?? []);
        const results = await runActions(r.actions, handlers);
        setDone(results);
        reply = r.reply.split(/\n\s*Sources and further reading:/i)[0].trim();
        const failed = results.filter((x) => !x.ok).map((x) => x.text);
        if (failed.length) reply = `${reply} ${failed.join(' ')}`.trim();
        history.current = [...history.current, { role: 'assistant' as const, content: reply }].slice(-10);
        logHistory('question', q, { voice: true, tools: r.tools_used });
      } catch (e) {
        reply = e instanceof Error ? `Sorry, I couldn't do that: ${e.message}.` : 'Sorry, something went wrong.';
      }
      if (id !== session.current) return;
      setAnswer(reply);
      setPhase('speaking');
      await speaker.current.speak(reply);
      setEngine(speaker.current.engine);
      if (id === session.current) void listenRef.current(id);
    },
    [handlers, close]
  );

  const listenTurn = useCallback(
    async (id: number, quietTurns = 0): Promise<void> => {
      if (id !== session.current) return;
      setPhase('listening');
      if (useBrowserStt.current) {
        if (!canListen()) {
          setError('Voice input is not available in this browser. Type your request instead.');
          setTyping(true);
          return setPhase('paused');
        }
        let finalText = '';
        abort.current = new AbortController();
        const signal = abort.current.signal;
        await new Promise<void>((resolve) => {
          const stop = listen({ lang, onInterim: setHeard, onFinal: (t) => (finalText = t), onError: (m) => setError(m), onEnd: resolve });
          signal.addEventListener('abort', stop);
        });
        if (id !== session.current) return;
        if (!finalText) return quietTurns >= 1 ? setPhase('paused') : listenTurn(id, quietTurns + 1);
        return respond(finalText, id);
      }
      try {
        if (!mic.current) {
          mic.current = new LiveMic();
          await mic.current.open();
        }
      } catch {
        mic.current = null;
        setError('Microphone access was blocked. Allow the microphone for this site, or type instead.');
        setTyping(true);
        return setPhase('paused');
      }
      abort.current = new AbortController();
      const blob = await mic.current.capture({ onLevel: setLevel, signal: abort.current.signal }).catch(() => null);
      if (id !== session.current) return;
      if (!blob) return quietTurns >= 1 ? setPhase('paused') : listenTurn(id, quietTurns + 1);
      setPhase('transcribing');
      let text = '';
      try {
        text = await api.transcribe(blob, lang.slice(0, 2));
      } catch {
        // Server speech recognition unavailable: use the browser's own for this session.
        if (canListen()) {
          useBrowserStt.current = true;
          setError('Switched to this browser’s speech recognition.');
          return listenTurn(id, quietTurns);
        }
        setError('Speech recognition is unavailable right now. Type your request instead.');
        setTyping(true);
        return setPhase('paused');
      }
      if (id !== session.current) return;
      // Whisper sometimes returns these for silence or noise.
      if (!text || /^(thank you|thanks for watching|you)[.!]?$/i.test(text)) return listenTurn(id, quietTurns + 1);
      return respond(text, id);
    },
    [lang, respond]
  );
  useEffect(() => { listenRef.current = listenTurn; }, [listenTurn]);

  const start = useCallback(() => {
    unlockAudio();
    stopAll();
    const id = ++session.current;
    setOpen(true);
    setHeard('');
    setAnswer('');
    setSteps([]);
    setDone([]);
    setError('');
    void listenTurn(id);
  }, [listenTurn, stopAll]);

  /** Tap on the orb: interrupt speech, end the current sentence, or resume. */
  const tapOrb = () => {
    unlockAudio();
    if (phase === 'speaking') return speaker.current.stop();
    if (phase === 'listening') return mic.current?.finish();
    if (phase === 'paused' || phase === 'idle') void listenTurn(++session.current);
  };

  const pause = () => {
    if (phase === 'paused') return tapOrb();
    abort.current?.abort();
    speaker.current.stop();
    session.current++;
    setLevel(0);
    setPhase('paused');
  };

  const sendText = (t: string) => {
    if (!t.trim()) return;
    unlockAudio();
    abort.current?.abort();
    speaker.current.stop();
    void respond(t, ++session.current);
  };

  // Opened from the installed app's "Talk to VITTIYA" shortcut: wait for a tap (browsers need one to use audio).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('voice') === '1') {
      setOpen(true);
      setPhase('paused');
    }
  }, []);

  // Alt+V (Option+V on Mac) opens or closes; Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'KeyV') {
        e.preventDefault();
        if (open) close();
        else start();
      } else if (e.key === 'Escape' && open) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, start, close]);

  useEffect(() => () => stopAll(), [stopAll]);

  const scale = 1 + level * (phase === 'speaking' ? 0.35 : 0.5);
  const orbClass =
    phase === 'thinking' || phase === 'transcribing'
      ? 'voice-orb voice-orb-think'
      : phase === 'speaking'
        ? 'voice-orb voice-orb-speak'
        : phase === 'paused'
          ? 'voice-orb voice-orb-paused'
          : 'voice-orb';

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-[60] voice-backdrop flex flex-col fade-up" role="dialog" aria-label="VITTIYA voice assistant">
          <div className="flex items-center justify-between px-4 sm:px-8 pt-4 gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Sparkles className="w-4 h-4 text-brand" /> VITTIYA Live
              <span className="chip text-[10px]">{engine === 'natural' && voice !== 'device' && lang.startsWith('en') ? 'Natural voice' : 'Device voice'}</span>
            </div>
            <div className="flex items-center gap-2">
              <select className="input text-xs py-1.5" value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice">
                {NATURAL_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
              <select className="input text-xs py-1.5" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
                {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </div>
          </div>

          <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-6 min-h-0">
            <button onClick={tapOrb} className="relative w-40 h-40 sm:w-48 sm:h-48 rounded-full focus:outline-none shrink-0" aria-label={PHASE_TEXT[phase]}>
              <span className={orbClass} style={{ transform: `scale(${scale.toFixed(3)})` }} />
              <span className="absolute inset-0 flex items-center justify-center">
                {phase === 'paused' ? <MicOff className="w-8 h-8 text-white/80" /> : phase === 'listening' ? <Mic className="w-8 h-8 text-white/90" /> : null}
              </span>
            </button>
            <div className="text-sm text-[var(--text-secondary)] h-5" aria-live="polite">{PHASE_TEXT[phase]}</div>
            <div className="max-w-2xl w-full space-y-3 overflow-y-auto max-h-[38vh]">
              {heard && <p className="text-base text-[var(--text-secondary)]">“{heard}”</p>}
              {!!steps.length && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {steps.map((s, i) => (
                    <span key={i} className="chip text-[10px] flex items-center gap-1">
                      {s.ok ? <CheckCircle2 className="w-3 h-3 text-up" /> : <XCircle className="w-3 h-3 text-down" />} {s.label}
                    </span>
                  ))}
                </div>
              )}
              {answer && <p className="text-xl sm:text-2xl font-semibold leading-snug text-[var(--text-primary)] whitespace-pre-line">{caption(answer)}</p>}
              {done.map((d, i) => (
                <p key={i} className={`text-sm ${d.ok ? 'text-up' : 'text-down'}`}>{d.text}</p>
              ))}
              {error && <p className="text-xs text-[var(--warn)]">{error}</p>}
              {!heard && !answer && (
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className="chip text-xs hover:bg-[var(--brand-soft)]" onClick={() => sendText(s)}>{s}</button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="pb-6 px-4 flex flex-col items-center gap-3">
            {typing && (
              <form className="w-full max-w-xl flex gap-2" onSubmit={(e) => { e.preventDefault(); sendText(typed); setTyped(''); }}>
                <input autoFocus className="input flex-1" placeholder="Type a request…" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type a request" />
                <button type="submit" className="groww-btn-primary px-3" aria-label="Send"><Send className="w-4 h-4" /></button>
              </form>
            )}
            <div className="flex items-center gap-4">
              <button className="w-12 h-12 rounded-full btn-ghost flex items-center justify-center" onClick={() => setTyping(!typing)} aria-label="Type instead" title="Type instead">
                <Keyboard className="w-5 h-5" />
              </button>
              <button
                className={`w-14 h-14 rounded-full flex items-center justify-center ${phase === 'paused' ? 'bg-[var(--brand)] text-[#04110D]' : 'btn-ghost'}`}
                onClick={pause}
                aria-label={phase === 'paused' ? 'Resume listening' : 'Pause'}
                title={phase === 'paused' ? 'Resume listening' : 'Pause'}
              >
                {phase === 'paused' ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
              </button>
              <button className="w-12 h-12 rounded-full bg-[var(--down)] text-white flex items-center justify-center" onClick={close} aria-label="End voice session" title="End (Esc)">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-[10px] text-[var(--text-muted)] text-center">Hands-free: speak, pause, and VITTIYA answers and acts. Say “bye” to end. Paper trades use virtual money only.</p>
          </div>
        </div>
      )}
      {!open && (
        <button
          onClick={start}
          className="fixed bottom-5 left-4 sm:left-5 z-50 h-14 pl-2.5 pr-2.5 sm:pr-5 rounded-full flex items-center gap-2 shadow-lg transition-transform hover:scale-105 voice-launch text-white font-semibold text-sm"
          aria-label="Talk to VITTIYA"
          title={`Talk to VITTIYA (${SHORTCUT})`}
        >
          <span className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center"><Mic className="w-5 h-5" /></span>
          <span className="hidden sm:inline">Talk to VITTIYA</span>
        </button>
      )}
    </>
  );
};
