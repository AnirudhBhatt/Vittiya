import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Keyboard, Mic, MicOff, RotateCcw, Send, Sparkles, X, XCircle } from 'lucide-react';
import { api, type AgentStep, type ChatReply } from '../../services/api';
import { getSyncCode, logHistory } from '../../lib/sync';
import { runActions, type AppHandlers } from '../../lib/appActions';
import { canListen, listen } from '../../lib/speech';
import { LiveMic, NATURAL_VOICES, Speaker, canRecord, unlockAudio } from '../../lib/voice';
import { WELCOME, contextSize, newId, readChat, toApiHistory, writeChat } from '../../lib/conversation';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SHORTCUT = IS_MAC ? '⌥V' : 'Alt+V';

type Phase = 'idle' | 'listening' | 'continuing' | 'transcribing' | 'thinking' | 'speaking' | 'paused';

const PHASE_TEXT: Record<Phase, string> = {
  idle: 'Starting…',
  listening: 'Listening',
  continuing: 'Go on, I’m listening…',
  transcribing: 'Got it…',
  thinking: 'Working on it · keep talking to add more',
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
/** What speech recognition tends to return for silence or background noise. */
const JUNK = /^(thank you|thanks for watching|thank you for watching|you|\.+|please subscribe.*|subtitles by.*)[.!]?$/i;
const clean = (t: string) => (JUNK.test(t.trim()) ? '' : t.trim());
/** True when a transcript stops mid-sentence ("What is the price of…", "Compare Infosys and"), so we wait for the rest. */
const TRAILING_WORD = /\b(and|or|but|so|of|the|a|an|to|with|for|like|about|from|in|on|at|my|your|also|because|then|versus|vs|um+|uh+|er+|hmm+)$/i;
function looksUnfinished(raw: string): boolean {
  const t = raw.trim();
  if (!t || t.endsWith('?')) return false;
  if (/(,|…|\.\.\.|-)$/.test(t)) return true;
  return TRAILING_WORD.test(t.replace(/[.!]+$/, '').trim());
}

type Reply = { r?: ChatReply; e?: unknown };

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
  const [remembered, setRemembered] = useState(0);

  const mic = useRef<LiveMic | null>(null);
  const speaker = useRef(new Speaker());
  const session = useRef(0);
  const abort = useRef<AbortController | null>(null);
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

  /** Forget the conversation (here and in the chat screen) and start over. */
  const startFresh = () => {
    writeChat([{ ...WELCOME, time: Date.now() }]);
    setRemembered(0);
    setHeard('');
    setAnswer('');
    setSteps([]);
    setDone([]);
  };

  /**
   * One request: think, act on screen, answer aloud, then listen again. While it
   * works the microphone stays open, so if the user carries on talking their
   * words join this question and it is asked again as one.
   */
  const respond = useCallback(
    async (text: string, id: number, merge = false): Promise<void> => {
      const q = text.trim();
      if (!q || id !== session.current) return;
      if (BYE.test(q)) return close();
      setHeard(q);
      setAnswer('');
      setSteps([]);
      setDone([]);
      setError('');
      setPhase('thinking');

      // The question joins the conversation shared with the chat screen.
      let convo = readChat();
      const last = convo[convo.length - 1];
      if (merge && last?.role === 'user' && last.voice) convo = [...convo.slice(0, -1), { ...last, content: q, time: Date.now() }];
      else convo = [...convo, { id: newId('u'), role: 'user' as const, content: q, time: Date.now(), voice: true }];
      writeChat(convo);
      setRemembered(contextSize(convo));

      const turn = new AbortController();
      const chatCtrl = new AbortController();
      const listenCtrl = new AbortController();
      turn.signal.addEventListener('abort', () => { chatCtrl.abort(); listenCtrl.abort(); });
      abort.current = turn;

      const replyP: Promise<Reply> = api.chat(toApiHistory(convo), getSyncCode(), true, chatCtrl.signal).then((r) => ({ r }), (e: unknown) => ({ e }));
      let talking = false;
      const moreP: Promise<Blob | null> =
        mic.current && !useBrowserStt.current
          ? mic.current
              .capture({
                signal: listenCtrl.signal,
                noSpeechMs: 120000,
                maxMs: 60000,
                onSpeech: () => { talking = true; setPhase('continuing'); },
                onLevel: (v) => { if (talking) setLevel(v); }
              })
              .catch(() => null)
          : new Promise<Blob | null>(() => undefined);

      const first = await Promise.race([replyP.then((x) => ({ kind: 'reply' as const, x })), moreP.then((blob) => ({ kind: 'more' as const, blob }))]);
      if (id !== session.current) return;
      let res: Reply | null = first.kind === 'reply' ? first.x : null;
      let blob: Blob | null = first.kind === 'more' ? first.blob : null;
      if (first.kind === 'reply') {
        // The answer is ready; if the user is mid-sentence, hear them out before deciding.
        if (talking) blob = await moreP;
        else listenCtrl.abort();
      }
      if (id !== session.current) return;
      if (blob) {
        setPhase('transcribing');
        let extra = '';
        try {
          extra = clean(await api.transcribe(blob, lang.slice(0, 2)));
        } catch {
          extra = '';
        }
        if (id !== session.current) return;
        if (extra) {
          chatCtrl.abort();
          return respond(`${q} ${extra}`, id, true);
        }
        setPhase('thinking');
      }
      if (!res) res = await replyP;
      if (id !== session.current) return;

      let reply = '';
      if (res.r) {
        const r = res.r;
        setSteps(r.steps ?? []);
        const results = await runActions(r.actions, handlers);
        setDone(results);
        reply = r.reply.split(/\n\s*Sources and further reading:/i)[0].trim();
        const failed = results.filter((x) => !x.ok).map((x) => x.text);
        if (failed.length) reply = `${reply} ${failed.join(' ')}`.trim();
        writeChat([
          ...readChat(),
          {
            id: newId('a'), role: 'assistant', content: reply, time: Date.now(), voice: true, tab: r.tab, tabName: r.tabName,
            symbol: r.symbol, tools: r.tools_used, steps: r.steps, elapsed: r.elapsed, notice: r.notice, team: r.team
          }
        ]);
        logHistory('question', q, { voice: true, tools: r.tools_used });
      } else {
        const e = res.e;
        reply = e instanceof Error ? `Sorry, I couldn't do that: ${e.message}.` : 'Sorry, something went wrong.';
      }
      if (id !== session.current) return;
      setAnswer(reply);
      setPhase('speaking');
      await speaker.current.speak(reply);
      setEngine(speaker.current.engine);
      if (id === session.current) void listenRef.current(id);
    },
    [handlers, close, lang]
  );

  /** Browser speech recognition for one utterance. */
  const browserListen = useCallback(
    (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        let finalText = '';
        const stop = listen({ lang, onInterim: setHeard, onFinal: (t) => (finalText = t), onError: (m) => setError(m), onEnd: () => resolve(finalText) });
        signal.addEventListener('abort', stop);
      }),
    [lang]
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
        abort.current = new AbortController();
        let text = await browserListen(abort.current.signal);
        if (id !== session.current) return;
        if (!text) return quietTurns >= 1 ? setPhase('paused') : listenTurn(id, quietTurns + 1);
        if (looksUnfinished(text)) {
          setPhase('continuing');
          const more = await browserListen(abort.current.signal);
          if (id !== session.current) return;
          if (more) text = `${text} ${more}`;
        }
        return respond(text, id);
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
        text = clean(await api.transcribe(blob, lang.slice(0, 2)));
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
      if (!text) return listenTurn(id, quietTurns + 1);
      // Stopped mid-sentence: wait a little for the rest before answering.
      for (let i = 0; i < 2 && looksUnfinished(text) && mic.current; i++) {
        setHeard(`${text} …`);
        setPhase('continuing');
        abort.current = new AbortController();
        const more = await mic.current.capture({ onLevel: setLevel, signal: abort.current.signal, noSpeechMs: 3500 }).catch(() => null);
        if (id !== session.current) return;
        if (!more) break;
        setPhase('transcribing');
        const extra = clean(await api.transcribe(more, lang.slice(0, 2)).catch(() => ''));
        if (id !== session.current) return;
        if (!extra) break;
        text = `${text} ${extra}`;
      }
      return respond(text, id);
    },
    [lang, respond, browserListen]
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
    setRemembered(contextSize(readChat()));
    void listenTurn(id);
  }, [listenTurn, stopAll]);

  /** Tap on the orb: interrupt speech, end the current sentence, or resume. */
  const tapOrb = () => {
    unlockAudio();
    if (phase === 'speaking') return speaker.current.stop();
    if (phase === 'listening' || phase === 'continuing') return mic.current?.finish();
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
      setRemembered(contextSize(readChat()));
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
            <div className="flex items-center gap-2 text-sm font-semibold flex-wrap">
              <Sparkles className="w-4 h-4 text-brand" /> VITTIYA Live
              <span className="chip text-[10px]">{engine === 'natural' && voice !== 'device' && lang.startsWith('en') ? 'Natural voice' : 'Device voice'}</span>
              {remembered > 0 && (
                <button
                  className="chip text-[10px] hover:bg-[var(--brand-soft)] flex items-center gap-1"
                  onClick={startFresh}
                  title="Your voice and chat questions are one conversation, so follow-ups work. Click to start a new one."
                >
                  Remembers {remembered} earlier {remembered === 1 ? 'question' : 'questions'} <RotateCcw className="w-3 h-3" />
                </button>
              )}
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
                {phase === 'paused' ? <MicOff className="w-8 h-8 text-white/80" /> : phase === 'listening' || phase === 'continuing' ? <Mic className="w-8 h-8 text-white/90" /> : null}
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
            <p className="text-[10px] text-[var(--text-muted)] text-center">
              Hands-free: speak naturally, even in parts, and VITTIYA answers and acts. Follow-ups like “and TCS?” work. Say “bye” to end. Paper trades use virtual money only.
            </p>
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
