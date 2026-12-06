import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Square, Volume2, VolumeX, X } from 'lucide-react';
import { api, type NewsArticle } from '../../services/api';
import { getSyncCode, logHistory } from '../../lib/sync';
import { loadAccount, placeOrder } from '../../lib/paper';
import { VOICE_LANGS, canListen, canSpeak, listen, speak, stopSpeaking } from '../../lib/speech';

interface Props {
  onNavigateTab: (tab: string) => void;
  onSelectStock: (symbol: string) => void;
  onSetTheme: (theme: 'dark' | 'light') => void;
  news: NewsArticle[];
}

interface Entry {
  role: 'user' | 'assistant';
  text: string;
  action?: { label: string; run: () => void };
}

/** Spoken names for each tab, most specific first. */
const TAB_WORDS: [RegExp, string, string][] = [
  [/paper|practice|practise|virtual|demo trad/, 'paper', 'Paper Trading'],
  [/all stocks|stock list|every stock|screener/, 'allStocks', 'All Stocks'],
  [/explore|stocks? (page|tab|section)|^stocks?$|market(s)? page/, 'dashboard', 'Explore Stocks'],
  [/news|headline|radar/, 'news', 'News Radar'],
  [/brain/, 'brain', 'Causal Brain'],
  [/causal|dag|scenario|what if|simulat/, 'causal', 'Causal DAG'],
  [/ipo/, 'ipos', 'IPOs'],
  [/commodit|gold|crude|oil|silver/, 'commodities', 'Commodities'],
  [/currenc|forex|\bfx\b|rupee|dollar|exchange rate/, 'currency', 'FX & Currency'],
  [/heat ?map|global|world|map/, 'heatmap', 'Global Heatmap'],
  [/supply/, 'supply', 'Supply Chain'],
  [/stress|portfolio|risk/, 'portfolio', 'Portfolio Stress'],
  [/calculat|sip|emi|tax/, 'calcHub', 'Calculators'],
  [/assistant|chat|agent|ai\b/, 'chat', 'AI Assistant'],
  [/history|activity/, 'history', 'My History'],
  [/dashboard|home|main/, 'masterDashboard', 'Dashboard']
];

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  ek: 1, do: 2, teen: 3, char: 4, paanch: 5, das: 10, bees: 20, pachas: 50, sau: 100
};

const toQty = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w] ?? NaN);

const HELP =
  'You can say things like: open IPOs, show Infosys, price of TCS, buy 10 shares of Reliance, sell 5 TCS, how is my paper trading, read the headlines, dark mode, or ask any market question.';

const tabFor = (target: string) => TAB_WORDS.find(([re]) => re.test(target));

async function resolveIndian(name: string) {
  const r = await api.search(name.replace(/\b(shares?|stocks?|ltd|limited|the)\b/g, '').trim());
  return r.results.find((x) => /\.NS$/.test(x.yf_symbol)) ?? r.results.find((x) => /\.BO$/.test(x.yf_symbol)) ?? null;
}

async function resolveAny(name: string) {
  const r = await api.search(name.replace(/\b(shares?|stocks?|chart|price|ltd|limited|the)\b/g, '').trim());
  return r.results.find((x) => /\.NS$/.test(x.yf_symbol)) ?? r.results[0] ?? null;
}

const inr = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const VoiceAssistant: React.FC<Props> = ({ onNavigateTab, onSelectStock, onSetTheme, news }) => {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [typed, setTyped] = useState('');
  const [voiceOut, setVoiceOut] = useState(() => localStorage.getItem('vittiya_voice_out') !== 'off');
  const [lang, setLang] = useState(() => localStorage.getItem('vittiya_voice_lang') || 'en-IN');
  const stopRef = useRef<() => void>(() => undefined);
  const chatRef = useRef<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { localStorage.setItem('vittiya_voice_out', voiceOut ? 'on' : 'off'); }, [voiceOut]);
  useEffect(() => { localStorage.setItem('vittiya_voice_lang', lang); }, [lang]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [entries, interim]);

  const reply = useCallback(
    (text: string, action?: Entry['action']) => {
      setEntries((e) => [...e, { role: 'assistant' as const, text, action }].slice(-30));
      if (voiceOut) speak(text, { lang });
    },
    [voiceOut, lang]
  );

  const handle = useCallback(
    async (raw: string) => {
      const said = raw.trim();
      if (!said) return;
      setEntries((e) => [...e, { role: 'user' as const, text: said }].slice(-30));
      const t = said.toLowerCase().replace(/[?!,.]/g, ' ').replace(/\s+/g, ' ').trim();
      setBusy(true);
      try {
        if (/^(stop|cancel|quiet|be quiet|shut up|silence|chup)\b/.test(t)) {
          stopSpeaking();
          return;
        }
        if (/^(help|what can you do|commands)/.test(t)) return reply(HELP);
        const theme = t.match(/\b(dark|light|night|day)\s*(mode|theme)\b/);
        if (theme) {
          const mode = theme[1] === 'dark' || theme[1] === 'night' ? 'dark' : 'light';
          onSetTheme(mode);
          return reply(`Switched to ${mode} mode.`);
        }

        // Paper trading orders: "buy 10 shares of TCS", "sell five infosys", "buy TCS 10 shares"
        let order: [string, string, string] | null = null;
        const o1 = t.match(/\b(buy|sell|purchase|kharido|becho)\s+(\d+|[a-z]+)\s+(?:shares?\s+|stocks?\s+|units?\s+)?(?:of\s+)?(.+)$/);
        const o2 = t.match(/\b(buy|sell|purchase|kharido|becho)\s+(.+?)\s+(\d+)\s*(?:shares?|stocks?)?$/);
        if (o2) order = [o2[1], o2[3], o2[2]];
        else if (o1) order = [o1[1], o1[2], o1[3]];
        if (order) {
          const side = /sell|becho/.test(order[0]) ? 'SELL' : 'BUY';
          const qty = toQty(order[1]);
          if (!Number.isFinite(qty) || qty <= 0) return reply('How many shares? Say for example: buy 10 shares of TCS.');
          const stock = await resolveIndian(order[2]);
          if (!stock) return reply(`I could not find an NSE or BSE stock called ${order[2]}.`);
          try {
            const r = await placeOrder(stock.symbol, side, qty, stock.name);
            return reply(r.message, { label: 'Open Paper Trading', run: () => onNavigateTab('paper') });
          } catch (e) {
            return reply(e instanceof Error ? e.message : 'The paper order failed.');
          }
        }

        if (/(review|analy[sz]e|how am i (doing|trading)|how is my (paper )?trading|my trading (performance|report)|rate my trad)/.test(t)) {
          const acct = loadAccount();
          if (!acct.trades.length) {
            onNavigateTab('paper');
            return reply('You have no paper trades yet. I opened Paper Trading: say something like buy 10 shares of Infosys to start.');
          }
          const r = await api.paperReview(acct);
          onNavigateTab('paper');
          const m = r.metrics;
          const bench = r.benchmark ? ` The NIFTY 50 returned ${r.benchmark.return_pct} percent over the same period.` : '';
          const tip = r.improvements[0] ? ` Top thing to work on: ${r.improvements[0]}` : '';
          const good = r.strengths[0] ? ` Doing well: ${r.strengths[0]}` : '';
          const ret = Number(m.total_return_pct);
          const move = Math.abs(ret) < 0.01 ? 'flat so far' : `${ret > 0 ? 'up' : 'down'} ${Math.abs(ret)} percent`;
          return reply(`Your practice score is ${r.score} out of 100, ${r.grade}. Your account is ${move}.${Number(m.days_active) >= 1 ? bench : ''}${good}${tip}`);
        }

        if (/\bmy (paper )?(balance|cash|account|positions|holdings)\b/.test(t)) {
          const a = loadAccount();
          const pos = Object.entries(a.positions);
          return reply(
            `Your paper account has ${inr(a.cash)} in cash and ${pos.length} open position${pos.length === 1 ? '' : 's'}${pos.length ? `: ${pos.slice(0, 5).map(([s, p]) => `${p.qty} ${s}`).join(', ')}` : ''}.`,
            { label: 'Open Paper Trading', run: () => onNavigateTab('paper') }
          );
        }

        if (/\b(read|tell me|what are) (the |me the )?(latest |top |today'?s )?(news|headlines)\b/.test(t)) {
          const top = news.slice(0, 3);
          if (!top.length) return reply('The news feed is still loading. Try again in a moment.');
          return reply(`Top headlines. ${top.map((n, i) => `${i + 1}: ${n.title}, from ${n.source}.`).join(' ')}`, { label: 'Open News Radar', run: () => onNavigateTab('news') });
        }

        const price = t.match(/(?:price of|quote for|how is|how's|what is|what's)\s+(.+?)(?:\s+(?:trading|doing|stock|share|price|at|today|now))*$/);
        if (price && /(price|quote|trading|doing)/.test(t)) {
          const stock = await resolveAny(price[1]);
          if (!stock) return reply(`I could not find ${price[1]}.`);
          const q = (await api.quotes([stock.symbol])).quotes[stock.symbol];
          if (!q) return reply(`No live price for ${stock.name} right now.`);
          const cur = /\.(NS|BO)$/.test(q.yf_symbol) ? '₹' : '';
          return reply(
            `${stock.name} is at ${cur}${q.price.toLocaleString('en-IN')}, ${q.change_pct >= 0 ? 'up' : 'down'} ${Math.abs(q.change_pct).toFixed(2)} percent today. The market is ${q.market_state === 'OPEN' ? 'open' : 'closed'}.`,
            { label: `Open ${stock.symbol}`, run: () => onSelectStock(stock.symbol) }
          );
        }

        const nav = t.match(/^(?:please )?(?:open|go to|goto|show( me)?|take me to|switch to|navigate to|launch)\s+(?:the\s+)?(.+?)(?:\s+(?:tab|page|section|module))?$/);
        if (nav) {
          const target = nav[2];
          const tab = tabFor(target);
          if (tab && !/\b(chart|stock|share)s?\b.+/.test(target)) {
            onNavigateTab(tab[1]);
            return reply(`Opening ${tab[2]}.`);
          }
          const stock = await resolveAny(target);
          if (stock) {
            onSelectStock(stock.symbol);
            return reply(`Opening ${stock.name}.`);
          }
        }

        // Anything else goes to the research agent.
        chatRef.current = [...chatRef.current, { role: 'user' as const, content: said }].slice(-8);
        const r = await api.chat(chatRef.current, getSyncCode());
        chatRef.current = [...chatRef.current, { role: 'assistant' as const, content: r.reply }].slice(-8);
        logHistory('question', said);
        reply(r.reply, r.tab ? { label: `Open ${r.tabName ?? r.tab}`, run: () => onNavigateTab(r.tab!) } : undefined);
      } catch (e) {
        reply(e instanceof Error ? `Sorry, that did not work: ${e.message}` : 'Sorry, that did not work.');
      } finally {
        setBusy(false);
      }
    },
    [news, onNavigateTab, onSelectStock, onSetTheme, reply]
  );

  const startListening = useCallback(() => {
    stopSpeaking();
    setOpen(true);
    setInterim('');
    setListening(true);
    stopRef.current = listen({
      lang,
      onInterim: setInterim,
      onFinal: (text) => { setInterim(''); handle(text); },
      onError: (m) => setEntries((e) => [...e, { role: 'assistant' as const, text: m }]),
      onEnd: () => setListening(false)
    });
  }, [handle, lang]);

  // Alt+V toggles the microphone from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'v' || e.key === 'V' || e.code === 'KeyV')) {
        e.preventDefault();
        if (listening) stopRef.current();
        else startListening();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listening, startListening]);

  const supported = canListen();

  return (
    <>
      {open && (
        <div className="fixed bottom-24 left-4 sm:left-5 z-50 w-[calc(100vw-2rem)] sm:w-[380px] groww-card p-0 flex flex-col max-h-[70vh] fade-up" role="dialog" aria-label="Voice assistant">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
            <div>
              <div className="font-bold text-sm">Voice assistant</div>
              <div className="text-[10px] text-[var(--text-muted)]">Speak a command or a question · Alt+V</div>
            </div>
            <div className="flex items-center gap-1">
              <select className="input text-[11px] py-1 px-2" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Voice language">
                {VOICE_LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
              {canSpeak() && (
                <button className="btn-ghost p-1.5" onClick={() => { if (voiceOut) stopSpeaking(); setVoiceOut(!voiceOut); }} aria-label={voiceOut ? 'Mute spoken replies' : 'Speak replies'} title={voiceOut ? 'Mute spoken replies' : 'Speak replies'}>
                  {voiceOut ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              )}
              <button className="btn-ghost p-1.5" onClick={() => { stopRef.current(); stopSpeaking(); setOpen(false); }} aria-label="Close voice assistant">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 text-sm min-h-[140px]">
            {!entries.length && (
              <div className="text-xs text-[var(--text-secondary)] space-y-2">
                <p>{supported ? 'Tap the mic and speak.' : 'Voice input needs Chrome, Edge or Safari; you can still type commands below.'}</p>
                <div className="flex flex-wrap gap-1.5">
                  {['Open IPOs', 'Price of Reliance', 'Buy 10 shares of Infosys', 'How is my paper trading?', 'Read the headlines', 'What is the repo rate?'].map((s) => (
                    <button key={s} className="chip text-[10px] hover:bg-[var(--brand-soft)]" onClick={() => handle(s)}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {entries.map((e, i) => (
              <div key={i} className={e.role === 'user' ? 'text-right' : ''}>
                <div className={`inline-block max-w-[90%] rounded-2xl px-3 py-2 text-left whitespace-pre-line ${e.role === 'user' ? 'bg-[var(--brand-soft)]' : 'card-inner'}`}>
                  {e.role === 'assistant' ? e.text.split(/\n\s*Sources and further reading:/i)[0].replace(/\*\*/g, '').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1') : e.text}
                  {e.action && (
                    <button className="block mt-1.5 text-[11px] text-brand font-semibold" onClick={e.action.run}>{e.action.label} →</button>
                  )}
                </div>
              </div>
            ))}
            {interim && <div className="text-right text-[var(--text-secondary)] italic">{interim}…</div>}
            {busy && <div className="text-xs text-[var(--text-muted)]">Working on it…</div>}
            <div ref={endRef} />
          </div>
          <form
            className="flex items-center gap-2 px-3 py-2 border-t border-[var(--border-color)]"
            onSubmit={(e) => { e.preventDefault(); handle(typed); setTyped(''); }}
          >
            <input className="input flex-1 text-sm" placeholder="Or type a command…" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type a command" />
            <button type="submit" className="btn-ghost p-2" disabled={!typed.trim() || busy} aria-label="Send command"><Send className="w-4 h-4" /></button>
          </form>
        </div>
      )}
      <button
        onClick={() => (listening ? stopRef.current() : supported ? startListening() : setOpen(!open))}
        className={`fixed bottom-5 left-4 sm:left-5 z-50 w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-105 ${listening ? 'bg-[var(--down)] text-white pulse-glow' : 'bg-[var(--brand)] text-[#04110D]'}`}
        aria-label={listening ? 'Stop listening' : 'Start voice assistant'}
        title={supported ? (listening ? 'Listening… tap to stop' : 'Voice assistant (Alt+V)') : 'Voice assistant (type commands; voice needs Chrome, Edge or Safari)'}
      >
        {listening ? <Square className="w-5 h-5" /> : supported ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
      </button>
    </>
  );
};
