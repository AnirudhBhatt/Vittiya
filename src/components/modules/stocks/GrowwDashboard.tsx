import React, { useMemo, useState } from 'react';
import { BarChart2, Calculator, Network, Rocket, ShieldAlert, Star, X } from 'lucide-react';
import { api, type OverviewStock } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { usePersistentState } from '../../../hooks/usePersistentState';
import { formatNumber, formatPrice } from '../../../lib/format';
import { TradingViewChart } from '../../common/TradingViewChart';
import { TIMEFRAMES, type Timeframe } from '../../../lib/timeframes';
import { Change, ErrorState, LiveBadge, SectionHeader, Segmented, Skeleton, SkeletonRows, Sparkline } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
  onNavigateTab: (tabKey: string) => void;
}

const TOOLS = [
  { name: 'IPOs', desc: 'Open, upcoming & GMP', tab: 'ipos', icon: Rocket },
  { name: 'Causal DAG', desc: 'Simulate macro shocks', tab: 'causal', icon: Network },
  { name: 'Portfolio Stress', desc: 'Your holdings vs shocks', tab: 'portfolio', icon: ShieldAlert },
  { name: 'Calculators', desc: 'SIP, EMI, tax & more', tab: 'calcHub', icon: Calculator }
];

const StockRow: React.FC<{ s: OverviewStock; onClick: () => void }> = ({ s, onClick }) => (
  <button onClick={onClick} className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl hover:bg-[var(--card-hover)] transition-colors text-left">
    <div className="min-w-0 flex items-center gap-3">
      <div className="w-9 h-9 rounded-xl bg-[var(--card-inner)] border border-[var(--border-color)] flex items-center justify-center text-[10px] font-bold text-brand shrink-0">
        {s.symbol.slice(0, 3)}
      </div>
      <div className="min-w-0">
        <div className="text-sm font-semibold truncate">{s.name}</div>
        <div className="text-[11px] text-[var(--text-secondary)]">{s.symbol} · {s.sector}</div>
      </div>
    </div>
    <Sparkline data={s.sparkline} positive={s.is_positive} width={64} height={24} />
    <div className="text-right shrink-0 w-24">
      <div className="text-sm font-mono font-semibold tabular-nums">{formatPrice(s.price)}</div>
      <Change value={s.change_pct} text={s.change_pct_str} icon={false} className="text-[11px]" />
    </div>
  </button>
);

export const GrowwDashboard: React.FC<Props> = ({ onSelectStock, onNavigateTab }) => {
  const overview = useApi(() => api.overview(), [], 60000);
  const [view, setView] = useState<'Gainers' | 'Losers' | 'All Nifty 50'>('Gainers');
  const [chartSym, setChartSym] = useState('NIFTY');
  const [tf, setTf] = useState<Timeframe>('1D');
  const [watchlist, setWatchlist] = usePersistentState<string[]>('vittiya_watchlist', []);
  const watch = useApi(() => (watchlist.length ? api.quotes(watchlist) : Promise.resolve(null)), [watchlist.join(',')], 60000);
  const o = overview.data;

  const rows = useMemo(() => {
    if (!o) return [];
    if (view === 'Gainers') return o.gainers;
    if (view === 'Losers') return o.losers;
    return o.stocks;
  }, [o, view]);

  return (
    <div className="space-y-6 fade-up">
      <SectionHeader
        icon={<BarChart2 className="w-5 h-5" />}
        title="Explore Stocks"
        subtitle="Live Nifty 50 constituents, sector breadth and charts"
        right={o && <LiveBadge state={o.indices[0]?.market_state} stale={o.stale} updatedAt={overview.updatedAt} />}
      />

      {overview.error && !o && <ErrorState message={`Market data unavailable: ${overview.error}`} onRetry={overview.reload} />}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {(o?.indices ?? Array.from({ length: 6 })).map((idx, i) =>
          idx ? (
            <button
              key={idx.label}
              onClick={() => setChartSym(idx.yf_symbol)}
              className={`groww-card p-4 text-left space-y-1 transition-colors ${chartSym === idx.yf_symbol || (chartSym === 'NIFTY' && idx.label === 'NIFTY 50') ? 'border-[var(--brand)]' : 'hover:border-[var(--border-strong)]'}`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{idx.label}</div>
              <div className="font-mono font-bold tabular-nums">{formatNumber(idx.price)}</div>
              <Change value={idx.change_pct} text={idx.change_pct_str} className="text-xs" />
            </button>
          ) : (
            <Skeleton key={i} className="h-20 w-full" />
          )
        )}
      </div>

      <div className="groww-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-sm">
            Chart · {o?.indices.find((i) => i.yf_symbol === chartSym)?.label ?? (chartSym === 'NIFTY' ? 'NIFTY 50' : chartSym)}
          </h3>
          <Segmented options={TIMEFRAMES} value={tf} onChange={setTf} />
        </div>
        <TradingViewChart symbol={chartSym} timeframe={tf} height={300} showIndicators={false} />
      </div>

      <div className="grid lg:grid-cols-5 gap-6">
        <div className="groww-card p-5 lg:col-span-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm">Nifty 50 movers</h3>
            <Segmented options={['Gainers', 'Losers', 'All Nifty 50'] as const} value={view} onChange={setView} />
          </div>
          {!o ? <SkeletonRows rows={6} className="h-12" /> : (
            <div className="divide-y divide-[var(--border-color)] max-h-[520px] overflow-y-auto">
              {rows.map((s) => <StockRow key={s.symbol} s={s} onClick={() => onSelectStock(s.symbol)} />)}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 space-y-6">
          <div className="groww-card p-5 space-y-3">
            <h3 className="font-bold text-sm">Sectors today</h3>
            {!o ? <SkeletonRows rows={6} className="h-6" /> : (
              <div className="space-y-2">
                {o.sectors.map((s) => (
                  <button key={s.name} onClick={() => onSelectStock(s.top.symbol)} className="w-full flex items-center justify-between text-xs hover:bg-[var(--card-hover)] px-2 py-1.5 rounded-lg">
                    <span className="text-left">
                      <span className="font-semibold">{s.name}</span>
                      <span className="text-[var(--text-muted)]"> · {s.count} stocks · best {s.top.symbol}</span>
                    </span>
                    <Change value={s.change_pct} icon={false} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="groww-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-1.5"><Star className="w-4 h-4 text-[var(--warn)]" /> Your watchlist</h3>
              <span className="text-[11px] text-[var(--text-muted)]">saved in this browser</span>
            </div>
            {watchlist.length === 0 && (
              <p className="text-xs text-[var(--text-secondary)]">Open any stock and tap “Add to watchlist” to track it here.</p>
            )}
            {watchlist.map((sym) => {
              const q = watch.data?.quotes[sym];
              return (
                <div key={sym} className="flex items-center justify-between card-inner px-3 py-2">
                  <button onClick={() => onSelectStock(sym)} className="text-sm font-semibold hover:text-brand">{sym}</button>
                  <div className="flex items-center gap-3">
                    {q ? (
                      <span className="text-right">
                        <span className="text-sm font-mono tabular-nums">{formatNumber(q.price)}</span>{' '}
                        <Change value={q.change_pct} text={q.change_pct_str} icon={false} className="text-[11px]" />
                      </span>
                    ) : (
                      <Skeleton className="h-4 w-20" />
                    )}
                    <button aria-label={`Remove ${sym}`} onClick={() => setWatchlist(watchlist.filter((s) => s !== sym))} className="text-[var(--text-muted)] hover:text-[var(--down)]">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3">
            {TOOLS.map(({ name, desc, tab, icon: Icon }) => (
              <button key={name} onClick={() => onNavigateTab(tab)} className="groww-card groww-card-hover p-4 text-left space-y-1.5">
                <Icon className="w-5 h-5 text-brand" />
                <div className="text-sm font-semibold">{name}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">{desc}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
