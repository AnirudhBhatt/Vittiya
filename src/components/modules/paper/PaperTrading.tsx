import React, { useEffect, useMemo, useState } from 'react';
import { CandlestickChart, Mic, RotateCcw, Search, Sparkles, ThumbsUp, TrendingUp, Wrench } from 'lucide-react';
import { api, type PaperReview, type SearchResult } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber } from '../../../lib/format';
import { estimateCharges, placeOrder, resetAccount, usePaperAccount } from '../../../lib/paper';
import { Change, EmptyState, ErrorState, Modal, SectionHeader, SkeletonRows } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
  onNavigateTab: (tab: string) => void;
}

const inr = (v: number | null | undefined, d = 0) =>
  v == null ? '—' : `${v < 0 ? '−' : ''}₹${Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d })}`;

const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: React.ReactNode }> = ({ label, value, hint }) => (
  <div className="card-inner p-3 min-w-0">
    <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
    <div className="font-mono font-bold text-base truncate">{value}</div>
    {hint && <div className="text-[11px] text-[var(--text-secondary)] truncate">{hint}</div>}
  </div>
);

export const PaperTrading: React.FC<Props> = ({ onSelectStock, onNavigateTab }) => {
  const acct = usePaperAccount();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pick, setPick] = useState<{ symbol: string; name: string } | null>(null);
  const [qty, setQty] = useState('10');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [review, setReview] = useState<PaperReview | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);

  // Symbol search for the order ticket (Indian listings only).
  useEffect(() => {
    if (!q.trim() || (pick && q === pick.symbol)) return setResults([]);
    const t = setTimeout(async () => {
      try {
        const r = await api.search(q.trim());
        setResults(r.results.filter((x) => /\.(NS|BO)$/.test(x.yf_symbol)).slice(0, 6));
      } catch {
        setResults([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, pick]);

  const held = Object.keys(acct.positions);
  const watch = pick && !held.includes(pick.symbol) ? [...held, pick.symbol] : held;
  const live = useApi(() => (watch.length ? api.quotes(watch) : Promise.resolve(null)), [watch.join(',')], 30000);
  const quote = pick ? live.data?.quotes[pick.symbol] : undefined;

  const rows = useMemo(
    () =>
      held.map((s) => {
        const p = acct.positions[s];
        const lq = live.data?.quotes[s];
        const price = lq?.price ?? p.avg;
        return { s, p, price, value: price * p.qty, pnl: (price - p.avg) * p.qty, pnlPct: ((price - p.avg) / p.avg) * 100, day: lq?.change_pct, state: lq?.market_state };
      }).sort((a, b) => b.value - a.value),
    [held, acct.positions, live.data]
  );
  const holdingsValue = rows.reduce((a, r) => a + r.value, 0);
  const equity = acct.cash + holdingsValue;
  const unrealized = rows.reduce((a, r) => a + r.pnl, 0);
  const realized = acct.trades.reduce((a, t) => a + (t.realized ?? 0), 0);
  const totalPct = ((equity - acct.start_cash) / acct.start_cash) * 100;

  const n = Math.floor(Number(qty));
  const estValue = quote?.price && n > 0 ? quote.price * n : null;

  const submit = async (side: 'BUY' | 'SELL') => {
    if (!pick) return setMsg({ ok: false, text: 'Search and choose a stock first.' });
    setBusy(true);
    setMsg(null);
    try {
      const r = await placeOrder(pick.symbol, side, n, pick.name);
      setMsg({ ok: true, text: r.message });
      live.reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Order failed' });
    } finally {
      setBusy(false);
    }
  };

  const runReview = async () => {
    setReviewing(true);
    setReviewErr(null);
    try {
      setReview(await api.paperReview(acct));
    } catch (e) {
      setReviewErr(e instanceof Error ? e.message : 'Review failed');
    } finally {
      setReviewing(false);
    }
  };

  const m = review?.metrics;

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<CandlestickChart className="w-5 h-5" />}
          title="Paper Trading"
          subtitle="Practise with ₹10,00,000 of virtual money. Orders fill at live NSE/BSE prices with realistic delivery charges, and nothing real is ever bought or sold."
          right={
            <>
              <span className="chip text-[10px] flex items-center gap-1"><Mic className="w-3 h-3" /> Try voice: “buy 10 shares of TCS”</span>
              <button className="btn-ghost text-xs flex items-center gap-1" onClick={() => setConfirmReset(true)}>
                <RotateCcw className="w-3.5 h-3.5" /> Reset account
              </button>
            </>
          }
        />
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat label="Account value" value={inr(equity)} hint={<Change value={totalPct} text={`${totalPct >= 0 ? '+' : ''}${totalPct.toFixed(2)}% overall`} icon={false} />} />
          <Stat label="Virtual cash" value={inr(acct.cash)} hint={`${formatNumber((acct.cash / equity) * 100, 1)}% of account`} />
          <Stat label="Holdings value" value={inr(holdingsValue)} hint={`${rows.length} open position${rows.length === 1 ? '' : 's'}`} />
          <Stat label="Unrealised P&L" value={<span className={unrealized >= 0 ? 'text-up' : 'text-down'}>{inr(unrealized)}</span>} hint="at live prices" />
          <Stat label="Realised P&L" value={<span className={realized >= 0 ? 'text-up' : 'text-down'}>{inr(realized)}</span>} hint={`${acct.trades.length} orders, after charges`} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <div className="groww-card p-5 space-y-3 lg:col-span-2">
          <h3 className="font-bold text-sm">Place an order</h3>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              className="input w-full pl-9"
              placeholder="Search NSE / BSE stock, e.g. Infosys"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPick(null); }}
              aria-label="Search stock to trade"
            />
            {results.length > 0 && (
              <div className="absolute z-20 mt-1 w-full groww-card p-1 max-h-64 overflow-y-auto">
                {results.map((r) => (
                  <button
                    key={r.yf_symbol}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--brand-soft)] text-sm"
                    onClick={() => { setPick({ symbol: r.symbol, name: r.name }); setQ(r.symbol); setResults([]); }}
                  >
                    <span className="font-semibold">{r.symbol}</span>{' '}
                    <span className="text-[var(--text-secondary)] text-xs">{r.name} · {r.exchange}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {pick && (
            <div className="card-inner p-3 flex items-center justify-between text-sm">
              <button className="text-left min-w-0" onClick={() => onSelectStock(pick.symbol)}>
                <div className="font-semibold truncate">{pick.name}</div>
                <div className="text-[11px] text-[var(--text-muted)]">{pick.symbol} · open chart ↗</div>
              </button>
              <div className="text-right font-mono">
                {quote ? <>
                  <div className="font-bold">{inr(quote.price, 2)}</div>
                  <Change value={quote.change_pct} text={quote.change_pct_str} icon={false} className="text-xs" />
                </> : live.loading ? '…' : '—'}
              </div>
            </div>
          )}
          <label className="block text-xs text-[var(--text-secondary)]">
            Quantity
            <input className="input w-full mt-1" type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          {estValue != null && (
            <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
              <div>Order value {inr(estValue, 2)} · est. charges {inr(estimateCharges('BUY', estValue), 2)} (buy) / {inr(estimateCharges('SELL', estValue), 2)} (sell)</div>
              {quote?.market_state !== 'OPEN' && <div>Market closed: the order fills at the last traded price.</div>}
              {acct.positions[pick!.symbol] && <div>You hold {acct.positions[pick!.symbol].qty} at avg {inr(acct.positions[pick!.symbol].avg, 2)}.</div>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button className="groww-btn-primary py-2 disabled:opacity-50" disabled={busy || !pick} onClick={() => submit('BUY')}>Buy</button>
            <button className="btn-ghost py-2 border-[var(--down)] text-down disabled:opacity-50" disabled={busy || !pick || !acct.positions[pick.symbol]} onClick={() => submit('SELL')}>Sell</button>
          </div>
          {msg && <p className={`text-xs ${msg.ok ? 'text-up' : 'text-down'}`} role="status">{msg.text}</p>}
          <p className="text-[10px] text-[var(--text-muted)]">Charges approximate equity delivery: STT 0.1% each side, exchange and SEBI fees with GST, stamp duty 0.015% on buys, zero brokerage.</p>
        </div>

        <div className="groww-card p-5 lg:col-span-3 space-y-3">
          <h3 className="font-bold text-sm">Open positions</h3>
          {!rows.length ? (
            <EmptyState title="No open positions" hint="Search for a stock and buy a few shares to start practising." icon={<TrendingUp className="w-5 h-5" />} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left px-2 py-2">Stock</th>
                    <th className="text-right px-2 py-2">Qty</th>
                    <th className="text-right px-2 py-2 hidden sm:table-cell">Avg</th>
                    <th className="text-right px-2 py-2">Price</th>
                    <th className="text-right px-2 py-2">P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.s} className="border-t border-[var(--border-color)] hover:bg-[var(--brand-soft)] cursor-pointer" onClick={() => { setPick({ symbol: r.s, name: r.p.name }); setQ(r.s); }}>
                      <td className="px-2 py-2"><div className="font-semibold">{r.s}</div><div className="text-[11px] text-[var(--text-secondary)] truncate max-w-[180px]">{r.p.name}</div></td>
                      <td className="px-2 py-2 text-right font-mono">{r.p.qty}</td>
                      <td className="px-2 py-2 text-right font-mono hidden sm:table-cell">{inr(r.p.avg, 2)}</td>
                      <td className="px-2 py-2 text-right font-mono">{inr(r.price, 2)}{r.day != null && <div><Change value={r.day} text={`${r.day >= 0 ? '+' : ''}${r.day.toFixed(2)}%`} icon={false} className="text-[10px]" /></div>}</td>
                      <td className={`px-2 py-2 text-right font-mono ${r.pnl >= 0 ? 'text-up' : 'text-down'}`}>{inr(r.pnl)}<div className="text-[10px]">{r.pnlPct >= 0 ? '+' : ''}{r.pnlPct.toFixed(2)}%</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] text-[var(--text-muted)]">Click a position to load it in the order ticket. Prices refresh every 30 seconds.</p>
        </div>
      </div>

      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Sparkles className="w-5 h-5" />}
          title="How am I trading?"
          subtitle="Analyses your orders against live prices and the NIFTY 50: returns, win rate, risk and habits."
          right={
            <>
              <button className="groww-btn-primary px-4 py-2 text-sm disabled:opacity-50" disabled={reviewing} onClick={runReview}>{reviewing ? 'Analysing…' : review ? 'Refresh review' : 'Analyse my trading'}</button>
              <button className="btn-ghost text-xs" onClick={() => onNavigateTab('chat')}>Ask the agent for coaching →</button>
            </>
          }
        />
        {reviewErr && <ErrorState message={reviewErr} onRetry={runReview} />}
        {reviewing && !review && <SkeletonRows rows={3} className="h-16" />}
        {review && m && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="card-inner p-3 col-span-2 md:col-span-1 flex items-center gap-3">
                <div className="w-14 h-14 rounded-full border-4 border-[var(--brand)] flex items-center justify-center font-mono font-bold text-lg">{review.score}</div>
                <div><div className="text-[10px] uppercase text-[var(--text-muted)]">Practice score</div><div className="font-bold">{review.grade}</div></div>
              </div>
              <Stat label="Your return" value={`${Number(m.total_return_pct ?? 0) >= 0 ? '+' : ''}${m.total_return_pct ?? 0}%`} hint={review.benchmark ? `NIFTY 50: ${review.benchmark.return_pct}%` : undefined} />
              <Stat label="Win rate" value={m.win_rate_pct != null ? `${m.win_rate_pct}%` : '—'} hint={`${m.closed_trades} closed trades`} />
              <Stat label="Payoff ratio" value={m.payoff_ratio ?? '—'} hint="avg win ÷ avg loss" />
              <Stat label="Largest position" value={m.largest_position_pct != null ? `${m.largest_position_pct}%` : '—'} hint={String(m.largest_position ?? '')} />
              <Stat label="Charges paid" value={inr(Number(m.charges_paid))} hint={`${m.orders_per_week} orders a week`} />
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="card-inner p-4">
                <div className="flex items-center gap-2 font-semibold text-sm mb-2 text-up"><ThumbsUp className="w-4 h-4" /> Doing well</div>
                {review.strengths.length ? <ul className="space-y-1.5 text-sm list-disc pl-5">{review.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="text-xs text-[var(--text-secondary)]">Nothing stands out yet. Keep trading and check back.</p>}
              </div>
              <div className="card-inner p-4">
                <div className="flex items-center gap-2 font-semibold text-sm mb-2 text-[var(--warn)]"><Wrench className="w-4 h-4" /> To improve</div>
                {review.improvements.length ? <ul className="space-y-1.5 text-sm list-disc pl-5">{review.improvements.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="text-xs text-[var(--text-secondary)]">No issues found in your trading so far.</p>}
              </div>
            </div>
            <p className="text-[10px] text-[var(--text-muted)]">{review.method} As of {new Date(review.as_of).toLocaleString('en-IN')}.</p>
          </div>
        )}
      </div>

      <div className="groww-card p-5 space-y-3">
        <h3 className="font-bold text-sm">Order history</h3>
        {!acct.trades.length ? (
          <p className="text-xs text-[var(--text-secondary)]">Your paper orders will appear here.</p>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] sticky top-0 bg-[var(--card-bg)]">
                <tr><th className="text-left px-2 py-2">Time</th><th className="text-left px-2 py-2">Order</th><th className="text-right px-2 py-2">Price</th><th className="text-right px-2 py-2 hidden sm:table-cell">Charges</th><th className="text-right px-2 py-2">Realised</th></tr>
              </thead>
              <tbody>
                {[...acct.trades].reverse().slice(0, 200).map((t) => (
                  <tr key={t.id} className="border-t border-[var(--border-color)]">
                    <td className="px-2 py-1.5 text-[var(--text-secondary)] whitespace-nowrap">{new Date(t.t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td className="px-2 py-1.5"><span className={t.side === 'BUY' ? 'text-up font-semibold' : 'text-down font-semibold'}>{t.side}</span> {t.qty} {t.sym}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{inr(t.price, 2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono hidden sm:table-cell">{inr(t.charges, 2)}</td>
                    <td className={`px-2 py-1.5 text-right font-mono ${t.realized == null ? '' : t.realized >= 0 ? 'text-up' : 'text-down'}`}>{t.realized == null ? '—' : inr(t.realized)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset paper account?">
        <p className="text-sm text-[var(--text-secondary)]">This clears all virtual positions and order history and gives you a fresh ₹10,00,000. It cannot be undone.</p>
        <div className="flex justify-end gap-2 mt-4">
          <button className="btn-ghost text-sm" onClick={() => setConfirmReset(false)}>Cancel</button>
          <button className="groww-btn-primary px-4 py-2 text-sm" onClick={() => { resetAccount(); setReview(null); setMsg(null); setConfirmReset(false); }}>Reset</button>
        </div>
      </Modal>
    </div>
  );
};
