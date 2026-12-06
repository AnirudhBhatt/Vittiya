import React, { useState } from 'react';
import { Play, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { api, type StressResult } from '../../../services/api';
import { usePersistentState } from '../../../hooks/usePersistentState';
import { logHistory } from '../../../lib/sync';
import { formatNumber, formatPrice } from '../../../lib/format';
import { EmptyState, ErrorState, SectionHeader, SkeletonRows } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
}

interface Holding {
  symbol: string;
  qty: number;
  avg_price?: number;
}

const PRESETS = [
  'Crude oil spikes to $110',
  'RBI cuts repo rate by 50 bps',
  'Rupee falls 5% against the dollar',
  'China restricts rare earth exports',
  'Fed raises rates unexpectedly',
  'Weak monsoon hits rural demand',
  'Gold surges 10%'
];

export const PortfolioStressTester: React.FC<Props> = ({ onSelectStock }) => {
  const [holdings, setHoldings] = usePersistentState<Holding[]>('vittiya_holdings', []);
  const [scenario, setScenario] = useState(PRESETS[0]);
  const [draft, setDraft] = useState({ symbol: '', qty: '', avg: '' });
  const [result, setResult] = useState<StressResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const symbol = draft.symbol.trim().toUpperCase().replace(/\.NS$/, '');
    const qty = Number(draft.qty);
    if (!symbol || !(qty > 0)) return;
    const avg = Number(draft.avg);
    const next = holdings.filter((h) => h.symbol !== symbol);
    setHoldings([...next, { symbol, qty, ...(avg > 0 ? { avg_price: avg } : {}) }]);
    logHistory('holding', `Added ${qty} ${symbol}${avg > 0 ? ` @ ₹${avg}` : ''} to holdings`, { symbol, qty, avg_price: avg || null });
    setDraft({ symbol: '', qty: '', avg: '' });
  };

  const run = async (sc = scenario) => {
    if (!holdings.length) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.stress(holdings, sc);
      setResult(res);
      logHistory('stress_test', `Stress test: ${sc}`, {
        portfolio_value: res.portfolio_value,
        scenario_pnl: res.scenario_pnl,
        scenario_pct: res.scenario_pct
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6">
        <SectionHeader
          icon={<ShieldAlert className="w-5 h-5" />}
          title="Portfolio Stress Test"
          subtitle="Enter your holdings, pick a macro shock, and see the estimated hit per stock using live prices, 1-year beta and the causal engine"
        />
      </div>

      <div className="grid lg:grid-cols-5 gap-5">
        <div className="lg:col-span-2 space-y-5">
          <div className="groww-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Your holdings</h3>
              <span className="text-[11px] text-[var(--text-muted)]">saved in this browser</span>
            </div>
            <form onSubmit={add} className="grid grid-cols-[1fr_70px_80px_auto] gap-2">
              <input className="input" placeholder="Symbol (e.g. TCS)" value={draft.symbol} onChange={(e) => setDraft({ ...draft, symbol: e.target.value })} aria-label="Symbol" />
              <input className="input" placeholder="Qty" type="number" min={0} value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} aria-label="Quantity" />
              <input className="input" placeholder="Avg ₹" type="number" min={0} value={draft.avg} onChange={(e) => setDraft({ ...draft, avg: e.target.value })} aria-label="Average price" />
              <button type="submit" className="groww-btn-primary px-3" aria-label="Add holding"><Plus className="w-4 h-4" /></button>
            </form>
            {holdings.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] text-center py-4">No holdings yet. Add your stocks above with quantity and, optionally, your average buy price.</p>
            ) : (
              <div className="divide-y divide-[var(--border-color)]">
                {holdings.map((h) => (
                  <div key={h.symbol} className="flex items-center justify-between py-2 text-sm">
                    <button onClick={() => onSelectStock(h.symbol)} className="font-semibold hover:text-brand">{h.symbol}</button>
                    <span className="flex items-center gap-3 text-xs font-mono text-[var(--text-secondary)]">
                      {h.qty} sh{h.avg_price ? ` @ ₹${formatNumber(h.avg_price)}` : ''}
                      <button aria-label={`Remove ${h.symbol}`} onClick={() => setHoldings(holdings.filter((x) => x.symbol !== h.symbol))} className="hover:text-[var(--down)]">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="groww-card p-5 space-y-3">
            <h3 className="font-bold text-sm">Shock scenario</h3>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p} onClick={() => setScenario(p)} className={`chip ${scenario === p ? 'border-[var(--brand)] text-brand' : 'hover:text-brand'}`}>{p}</button>
              ))}
            </div>
            <input className="input w-full" value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="Describe any shock, e.g. steel prices crash 15%" aria-label="Scenario" />
            <button onClick={() => run()} disabled={!holdings.length || loading || !scenario.trim()} className="groww-btn-primary w-full flex items-center justify-center gap-1.5 disabled:opacity-50">
              <Play className="w-4 h-4" /> {loading ? 'Running…' : 'Run stress test'}
            </button>
          </div>
        </div>

        <div className="lg:col-span-3 space-y-5">
          {error && <ErrorState message={error} onRetry={() => run()} />}
          {loading && <SkeletonRows rows={5} className="h-12" />}
          {!loading && !result && !error && (
            <div className="groww-card p-5">
              <EmptyState title="Run a scenario to see results" hint="Each holding’s estimated move combines its sector’s causal impact and its 1-year beta to the Nifty 50." />
            </div>
          )}
          {!loading && result && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="groww-card p-4">
                  <div className="text-[10px] uppercase font-semibold text-[var(--text-muted)]">Portfolio value</div>
                  <div className="font-mono font-bold text-lg">{formatPrice(result.portfolio_value, 'INR', 0)}</div>
                </div>
                <div className="groww-card p-4">
                  <div className="text-[10px] uppercase font-semibold text-[var(--text-muted)]">Scenario P&amp;L</div>
                  <div className={`font-mono font-bold text-lg ${result.scenario_pnl >= 0 ? 'text-up' : 'text-down'}`}>
                    {result.scenario_pnl >= 0 ? '+' : '−'}{formatPrice(Math.abs(result.scenario_pnl), 'INR', 0)}
                  </div>
                </div>
                <div className="groww-card p-4">
                  <div className="text-[10px] uppercase font-semibold text-[var(--text-muted)]">Portfolio move</div>
                  <div className={`font-mono font-bold text-lg ${result.scenario_pct >= 0 ? 'text-up' : 'text-down'}`}>
                    {result.scenario_pct >= 0 ? '+' : ''}{result.scenario_pct.toFixed(2)}%
                  </div>
                </div>
                <div className="groww-card p-4">
                  <div className="text-[10px] uppercase font-semibold text-[var(--text-muted)]">Confidence</div>
                  <div className="font-mono font-bold text-lg">{result.scores ? Math.round(result.scores.confidence * 100) : '—'}%</div>
                </div>
              </div>

              <div className="groww-card p-5 space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">{result.scenario}</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      <tr>
                        <th className="text-left px-2 py-2">Stock</th>
                        <th className="text-right px-2 py-2">Value</th>
                        <th className="text-right px-2 py-2 hidden sm:table-cell">Beta</th>
                        <th className="text-left px-2 py-2 hidden md:table-cell">Sector link</th>
                        <th className="text-right px-2 py-2">Est. move</th>
                        <th className="text-right px-2 py-2">Est. P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.holdings.map((r) => (
                        <tr key={r.symbol} className="border-t border-[var(--border-color)]">
                          <td className="px-2 py-2.5">
                            <button onClick={() => onSelectStock(r.symbol)} className="font-semibold hover:text-brand">{r.symbol}</button>
                            {r.error ? (
                              <div className="text-[11px] text-down">{r.error}</div>
                            ) : (
                              <div className="text-[11px] text-[var(--text-secondary)] font-mono">
                                {formatPrice(r.price, r.currency)} {r.unrealised_pnl != null && (
                                  <span className={r.unrealised_pnl >= 0 ? 'text-up' : 'text-down'}>· P&amp;L {formatPrice(r.unrealised_pnl, r.currency, 0)}</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono text-xs">{r.value != null ? formatPrice(r.value, r.currency, 0) : '—'}</td>
                          <td className="px-2 py-2.5 text-right font-mono text-xs hidden sm:table-cell">{r.beta ?? '—'}</td>
                          <td className="px-2 py-2.5 text-xs text-[var(--text-secondary)] hidden md:table-cell">{r.sector_node?.split(' (')[0] ?? '—'}</td>
                          <td className={`px-2 py-2.5 text-right font-mono text-xs font-semibold ${(r.scenario_move_pct ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>
                            {r.scenario_move_pct != null ? `${r.scenario_move_pct >= 0 ? '+' : ''}${r.scenario_move_pct.toFixed(2)}%` : '—'}
                          </td>
                          <td className={`px-2 py-2.5 text-right font-mono text-xs ${(r.scenario_pnl ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>
                            {r.scenario_pnl != null ? formatPrice(r.scenario_pnl, r.currency, 0) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">Method: {result.method}. A rough educational estimate, not a forecast or investment advice.</p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
