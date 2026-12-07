import { getSyncCode, logHistory } from '../../../lib/sync';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, CheckCircle2, ChevronDown, Loader2, Mic, RefreshCw, Send, ShieldCheck, Square, User, Volume2, VolumeX, Wrench, XCircle } from 'lucide-react';
import { canListen, listen, stopSpeaking } from '../../../lib/speech';
import { runActions, type AppHandlers } from '../../../lib/appActions';
import { Speaker, unlockAudio } from '../../../lib/voice';
import { api, type AgentStep } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { usePersistentState } from '../../../hooks/usePersistentState';
import { CHAT_KEY, WELCOME, contextSize, newId, toApiHistory, trimChat, type ChatMessage } from '../../../lib/conversation';

const THINKING = ['Reading the conversation', 'Planning the research', 'Gathering live market data', 'Reading news and sources', 'Writing the draft', 'Second model is cross-checking'];

const AgentTrace: React.FC<{ steps: AgentStep[]; elapsed?: number }> = ({ steps, elapsed }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-[11px]">
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1 text-[var(--text-secondary)] hover:text-brand">
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        Agent took {steps.length} step{steps.length === 1 ? '' : 's'}{elapsed ? ` in ${elapsed}s` : ''}
      </button>
      {open && (
        <ol className="mt-1.5 space-y-1 pl-1">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-1.5">
              {s.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-up shrink-0 mt-px" /> : <XCircle className="w-3.5 h-3.5 text-down shrink-0 mt-px" />}
              <span><span className="font-medium text-[var(--text-primary)]">{s.label}</span>{s.detail ? <span className="text-[var(--text-muted)]"> · {s.detail}</span> : null} <span className="text-[var(--text-muted)]">({s.seconds}s)</span></span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

interface Props {
  onNavigateTab: (tab: string) => void;
  onSelectStock: (symbol: string) => void;
  handlers?: AppHandlers;
}

const SUGGESTIONS = [
  'What is Tata Steel trading at and what is the news sentiment?',
  'Is Navin Fluorine stock good to invest in now?',
  'What happens to Indian stocks if crude spikes to $110?',
  'Which IPOs are open right now and what is their GMP?',
  'SIP of ₹5,000 for 15 years at 12% — what will it grow to?',
  'Summarise today’s most important market news',
  'I have ₹2,50,000 to invest. Help me diversify',
  'Compare TCS, Infosys and HCL Tech and tell me which looks strongest',
  'Which Indian IT stocks rose the most in the last session?',
  'Stress test my holdings if the rupee falls 5%',
  'Explain how the RBI repo rate affects inflation, with sources',
  'How does the VITTIYA causal engine work?'
];

const TOOL_LABELS: Record<string, string> = {
  get_quote: 'Live quote',
  get_stock_stats: 'Stock stats',
  search_symbol: 'Symbol search',
  get_news: 'News analyser',
  run_causal_simulation: 'Causal engine',
  get_ipos: 'IPO feed',
  calculate: 'Calculator',
  search_web: 'Web lookup',
  market_overview: 'Market overview',
  screen_stocks: 'Stock screener',
  compare_stocks: 'Comparison',
  stress_test_portfolio: 'Stress test',
  get_my_portfolio: 'My portfolio',
  plan_allocation: 'Allocation plan'
};

/** Minimal, safe markdown: paragraphs, bullet lists, tables, **bold**, `code` and http(s) links. */
const SAFE_URL = /^https?:\/\/[^\s<>"]+$/i;

function link(href: string, label: string, key: string) {
  const url = href.replace(/[).,;]+$/, '');
  if (!SAFE_URL.test(url)) return <React.Fragment key={key}>{label}</React.Fragment>;
  return (
    <a key={key} href={url} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2 break-words">
      {label === href ? `${new URL(url).hostname.replace(/^www\./, '')} ↗` : label}
    </a>
  );
}

function renderInline(text: string, key: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>"]+)/g);
  return parts.map((p, i) => {
    const k = `${key}-${i}`;
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={k}>{renderInline(p.slice(2, -2), k)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={k}>{p.slice(1, -1)}</code>;
    const md = p.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (md) return link(md[2], md[1], k);
    if (/^https?:\/\//.test(p)) return link(p, p, k);
    return <React.Fragment key={k}>{p}</React.Fragment>;
  });
}

function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: number) => {
    if (list.length) {
      blocks.push(
        <ul key={`ul-${k}`}>
          {list.map((li, i) => (
            <li key={i}>{renderInline(li, `li-${k}-${i}`)}</li>
          ))}
        </ul>
      );
      list = [];
    }
  };
  let table: string[][] = [];
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const flushTable = (k: number) => {
    if (!table.length) return;
    const [head, ...rows] = table;
    blocks.push(
      <div key={`t-${k}`} className="overflow-x-auto my-2">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>{head.map((c, i) => <th key={i} className="text-left px-2 py-1.5 border-b border-[var(--border-color)] font-semibold whitespace-nowrap">{renderInline(c, `th-${k}-${i}`)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri} className="border-b border-[var(--border-color)] last:border-0">
                {r.map((c, ci) => <td key={ci} className="px-2 py-1.5 align-top">{renderInline(c, `td-${k}-${ri}-${ci}`)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    table = [];
  };
  text.split('\n').forEach((line, idx) => {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush(idx);
      if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) table.push(cells(line));
      return;
    }
    flushTable(idx);
    const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (m) {
      list.push(m[1]);
      return;
    }
    flush(idx);
    if (line.trim()) {
      const heading = line.replace(/^#+\s*/, '');
      blocks.push(<p key={`p-${idx}`}>{renderInline(heading, `p-${idx}`)}</p>);
    }
  });
  flush(9999);
  flushTable(9999);
  return <div className="prose-chat">{blocks}</div>;
}

export const AIChatAssistant: React.FC<Props> = ({ onNavigateTab, onSelectStock, handlers }) => {
  const speaker = useRef(new Speaker());
  const [messages, setMessages] = usePersistentState<ChatMessage[]>(CHAT_KEY, [WELCOME]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const health = useApi(() => api.health(), []);

  const [thinkStep, setThinkStep] = useState(0);
  useEffect(() => {
    if (!busy) return setThinkStep(0);
    const t = setInterval(() => setThinkStep((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [busy]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const [speakReplies, setSpeakReplies] = usePersistentState('vittiya_chat_speak', false);
  const [dictating, setDictating] = useState(false);
  const stopDictation = useRef<() => void>(() => undefined);
  const viaVoice = useRef(false);
  useEffect(() => () => { speaker.current.stop(); stopSpeaking(); }, []);

  const dictate = () => {
    if (dictating) return stopDictation.current();
    speaker.current.stop();
    setDictating(true);
    stopDictation.current = listen({
      lang: localStorage.getItem('vittiya_voice_lang') || 'en-IN',
      onInterim: setInput,
      onFinal: (t) => { viaVoice.current = true; send(t); },
      onError: (m) => setInput(m),
      onEnd: () => setDictating(false)
    });
  };

  const send = async (text: string) => {
    unlockAudio();
    const q = text.trim();
    if (!q || busy) return;
    const spoken = viaVoice.current;
    const userMsg: ChatMessage = { id: newId('u'), role: 'user', content: q, time: Date.now(), voice: spoken || undefined };
    const next = trimChat([...messages, userMsg]);
    setMessages(next);
    setInput('');
    setBusy(true);
    try {
      const res = await api.chat(toApiHistory(next), getSyncCode());
      logHistory('question', q, { tab: res.tab ?? null, tools: res.tools_used });
      setMessages((prev) =>
        trimChat([
          ...prev,
          {
            id: newId('a'),
            role: 'assistant',
            content: res.reply,
            time: Date.now(),
            tab: res.tab,
            tabName: res.tabName,
            symbol: res.symbol,
            tools: res.tools_used,
            steps: res.steps,
            elapsed: res.elapsed,
            notice: res.notice,
            team: res.team
          }
        ])
      );
      if (speakReplies || viaVoice.current) {
        speaker.current.voice = localStorage.getItem('vittiya_voice_name') || 'hannah';
        speaker.current.lang = localStorage.getItem('vittiya_voice_lang') || 'en-IN';
        void speaker.current.speak(res.reply.split(/\n\s*Sources and further reading:/i)[0]);
      }
      viaVoice.current = false;
      if (handlers && res.actions?.length) {
        // Do in-place actions first (orders, watchlist, theme); screen changes last, since they leave this tab.
        const moves = new Set(['open_tab', 'open_stock', 'run_scenario']);
        const results = await runActions(res.actions.filter((a) => !moves.has(a.type)), handlers);
        if (results.length) {
          setMessages((prev) => [
            ...prev,
            { id: newId('x'), role: 'assistant', content: results.map((r) => `${r.ok ? '✓' : '✗'} ${r.text}`).join('\n'), time: Date.now(), error: results.some((r) => !r.ok) }
          ]);
        }
        void runActions(res.actions.filter((a) => moves.has(a.type)), handlers);
      }
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { id: newId('e'), role: 'assistant', content: `Sorry, I couldn't reach the assistant: ${(e as Error).message}`, time: Date.now(), error: true }
      ]);
    } finally {
      setBusy(false);
    }
  };

  const openTab = (m: ChatMessage) => {
    if (m.tab === 'stockDetail' && m.symbol) onSelectStock(m.symbol);
    else if (m.tab) onNavigateTab(m.tab);
  };

  return (
    <div className="flex flex-col h-[calc(100vh-190px)] min-h-[560px] groww-card overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[var(--brand)] to-indigo-600 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 className="font-bold text-base">VITTIYA Agent</h2>
            <p className="text-[11px] text-[var(--text-secondary)] truncate">
              {health.data?.llm
                ? `${health.data.reviewer ? 'Two-model research agent' : 'Autonomous research agent'} · live tools · remembers this conversation`
                : 'Live-data tools mode'}{' '}
              · not investment advice
            </p>
          </div>
        </div>
        {'speechSynthesis' in window && (
          <button onClick={() => { if (speakReplies) speaker.current.stop(); setSpeakReplies(!speakReplies); }} className="btn-ghost text-xs flex items-center gap-1.5" aria-pressed={speakReplies} title="Read replies aloud">
            {speakReplies ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />} {speakReplies ? 'Voice on' : 'Voice off'}
          </button>
        )}
        <button onClick={() => setMessages([{ ...WELCOME, time: Date.now() }])} className="btn-ghost text-xs flex items-center gap-1.5" aria-label="New chat">
          <RefreshCw className="w-3.5 h-3.5" /> New chat
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`flex items-start gap-3 max-w-3xl fade-up ${m.role === 'user' ? 'ml-auto flex-row-reverse' : ''}`}>
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                m.role === 'assistant' ? 'bg-[var(--brand-soft)] text-brand' : 'bg-indigo-600 text-white'
              }`}
            >
              {m.role === 'assistant' ? <Bot className="w-4 h-4" /> : <User className="w-4 h-4" />}
            </div>
            <div
              className={`px-4 py-3 rounded-2xl text-sm leading-relaxed space-y-2 ${
                m.role === 'user'
                  ? 'bg-[var(--brand)] text-[#04110D] font-medium rounded-tr-sm'
                  : `card-inner rounded-tl-sm ${m.error ? 'border-[var(--down)]' : ''}`
              }`}
            >
              {m.role === 'user' ? (
                <p className="flex items-start gap-1.5">
                  {m.voice && <Mic className="w-3.5 h-3.5 mt-[3px] shrink-0 opacity-70" aria-label="Spoken" />}
                  <span>{m.content}</span>
                </p>
              ) : (
                <Markdown text={m.content} />
              )}
              {m.notice && <p className="text-[11px] text-[var(--warn)]">{m.notice}</p>}
              {m.steps && m.steps.length > 0 && <AgentTrace steps={m.steps} elapsed={m.elapsed} />}
              {(m.tools?.length || m.tab || m.team?.reviewer) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-color)]">
                  {m.team?.reviewer && (
                    <span
                      className="chip text-brand"
                      title={`Drafted by ${m.team.drafter ?? 'the main model'} and cross-checked by ${m.team.reviewer}${m.team.verdict === 'revised' ? ', which refined the answer' : ''}`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      {m.team.drafter} + {m.team.reviewer}
                      {m.team.verdict === 'revised' ? ' · refined' : ' · verified'}
                    </span>
                  )}
                  {Array.from(new Set(m.tools ?? [])).map((t) => (
                    <span key={t} className="chip"><Wrench className="w-3 h-3" />{TOOL_LABELS[t] ?? t}</span>
                  ))}
                  {m.tab && m.tabName && (
                    <button
                      onClick={() => openTab(m)}
                      className="ml-auto text-xs font-semibold text-brand flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] hover:bg-[var(--brand)] hover:text-[#04110D] transition-colors"
                    >
                      Open {m.tab === 'stockDetail' && m.symbol ? m.symbol : m.tabName} <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] card-inner px-3 py-2 w-fit">
            <Loader2 className="w-4 h-4 animate-spin text-brand" /> {THINKING[Math.min(thinkStep, THINKING.length - 1)]}…
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="px-4 sm:px-6 py-2 border-t border-[var(--border-color)] flex gap-2 overflow-x-auto scrollbar-none">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => send(s)} disabled={busy} className="chip hover:text-[var(--text-primary)] hover:border-[var(--brand)] py-1.5 px-3 text-[11px] disabled:opacity-50">
            {s}
          </button>
        ))}
      </div>

      <form
        className="p-3 sm:p-4 border-t border-[var(--border-color)] flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            contextSize(messages) > 0
              ? 'Ask a follow-up (“and TCS?”, “compare them”) or anything new…'
              : 'Ask anything: a stock, an IPO, a what-if scenario, the economy or this project…'
          }
          className="input flex-1"
          aria-label="Message"
          maxLength={1000}
        />
        {canListen() && (
          <button type="button" onClick={dictate} disabled={busy} className={`p-3 rounded-xl border border-[var(--border-color)] ${dictating ? 'bg-[var(--down)] text-white pulse-glow' : 'btn-ghost'}`} aria-label={dictating ? 'Stop dictation' : 'Ask by voice'} title="Ask by voice">
            {dictating ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <button type="submit" disabled={!input.trim() || busy} className="groww-btn-primary p-3" aria-label="Send">
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
