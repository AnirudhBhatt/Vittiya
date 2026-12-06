import React, { useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, Info, ScanSearch, Search, Zap } from 'lucide-react';
import { api, type ScreenRow } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber, timeAgo } from '../../../lib/format';
import { EmptyState, ErrorState, LiveBadge, Skeleton, SkeletonRows, Sparkline } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
}

const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
const TONE = {
  bullish: { label: 'Bullish', cls: 'bg-[var(--up-soft)] text-up', icon: ArrowUpRight },
  bearish: { label: 'Bearish', cls: 'bg-[var(--down-soft)] text-down', icon: ArrowDownRight },
  neutral: { label: 'Activity', cls: 'bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] text-[var(--warn)]', icon: Zap }
} as const;

const RsiChip: React.FC<{ v: number | null }> = ({ v }) => {
  if (v == null) return <span className="text-[var(--text-muted)]">—</span>;
  const color = v < 30 ? 'var(--up)' : v > 70 ? 'var(--down)' : 'var(--text-secondary)';
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="relative w-12 h-1.5 rounded-full bg-[var(--card-inner)] overflow-hidden hidden sm:block">
        <span className="absolute inset-y-0 left-[30%] right-[30%] bg-[var(--border-color)]" />
        <span className="absolute top-0 bottom-0 w-1.5 rounded-full" style={{ left: `calc(${Math.min(100, Math.max(0, v))}% - 3px)`, background: color }} />
      </span>
      <span className="font-semibold tabular-nums" style={{ color }}>{v.toFixed(0)}</span>
    </span>
  );
};

const RangeBar: React.FC<{ low: number; high: number; price: number }> = ({ low, high, price }) => {
  const pos = high > low ? ((price - low) / (high - low)) * 100 : 50;
  return (
    <div className="w-28">
      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-[var(--down-soft)] via-[var(--card-inner)] to-[var(--up-soft)]">
        <span className="absolute -top-[3px] w-1 h-3 rounded-full bg-[var(--text-primary)]" style={{ left: `calc(${Math.min(100, Math.max(0, pos))}% - 2px)` }} />
      </div>
      <div className="flex justify-between text-[9px] text-[var(--text-muted)] mt-1 tabular-nums">
        <span>{formatNumber(low, 0)}</span>
        <span>{formatNumber(high, 0)}</span>
      </div>
    </div>
  );
};

export const TechnicalScreens: React.FC<Props> = ({ onSelectStock }) => {
  const res = useApi(() => api.screens(), [], 300000);
  const data = res.data;
  const [screen, setScreen] = useState('breakout_20d');
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState('');

  const titles = useMemo(() => Object.fromEntries((data?.screens ?? []).map((s) => [s.key, s.title])), [data]);
  const active = data?.screens.find((s) => s.key === screen);
  const sectors = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.sector))].sort(), [data]);

  const rows = useMemo(() => {
    if (!data) return [] as ScreenRow[];
    const q = query.trim().toLowerCase();
    const list = data.rows.filter(
      (r) => r.screens.includes(screen) && (!sector || r.sector === sector) && (!q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
    );
    const key: Record<string, (r: ScreenRow) => number> = {
      rsi_oversold: (r) => r.rsi ?? 0,
      rsi_overbought: (r) => -(r.rsi ?? 0),
      volume_shockers: (r) => -(r.vol_ratio ?? 0)
    };
    const bearish = active?.tone === 'bearish';
    return list.sort(key[screen] ?? ((a) => (bearish ? a.change_pct : -a.change_pct)));
  }, [data, screen, sector, query, active]);

  const groups = (['bullish', 'neutral', 'bearish'] as const).map((tone) => ({ tone, items: (data?.screens ?? []).filter((s) => s.tone === tone) }));

  return (
    <div className="space-y-5 fade-up">
      <div className="page-hero">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="eyebrow">
              <ScanSearch className="w-3.5 h-3.5" /> Technical screeners
            </div>
            <h1 className="page-title">Find today’s setups in seconds</h1>
            <p className="text-sm text-[var(--text-secondary)] max-w-2xl">
              Breakouts, momentum shifts, stretched RSI, 52-week extremes and unusual volume across {data ? data.scanned : 250} leading
              Indian stocks, computed from live daily candles.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data && <LiveBadge state={data.market_state} stale={data.stale} updatedAt={res.updatedAt} />}
          </div>
        </div>
      </div>

      {res.error && !data && <ErrorState message={`Screens unavailable: ${res.error}`} onRetry={res.reload} />}

      <div className="grid lg:grid-cols-3 gap-4">
        {groups.map(({ tone, items }) => {
          const T = TONE[tone];
          return (
            <div key={tone} className={`space-y-2 ${tone === 'neutral' ? 'lg:order-3' : ''}`}>
              <div className="stat-label px-1 flex items-center gap-1.5">
                <T.icon className="w-3.5 h-3.5" /> {T.label}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {!data && Array.from({ length: tone === 'neutral' ? 1 : 4 }).map((_, i) => <Skeleton key={i} className="h-[86px] w-full" />)}
                {items.map((s) => (
                  <button
                    key={s.key}
                    onClick={() => setScreen(s.key)}
                    className={`stat-card text-left transition-all hover:border-[var(--border-strong)] ${screen === s.key ? 'ring-2 ring-[var(--brand)] border-transparent' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold leading-tight">{s.title}</span>
                      <span className={`text-[10px] font-bold rounded-md px-1.5 py-0.5 ${T.cls}`}>{T.label}</span>
                    </div>
                    <div className="stat-value mt-2">{s.count}</div>
                    <div className="stat-sub">{s.count === 1 ? 'stock' : 'stocks'}</div>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="groww-card overflow-hidden">
        <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border-color)]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--brand)]" />
              <h2 className="font-bold">{active?.title ?? 'Screen'}</h2>
              {active && <span className={`text-[10px] font-bold rounded-md px-1.5 py-0.5 ${TONE[active.tone].cls}`}>{rows.length} matches</span>}
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1">{active?.desc}</p>
          </div>
          <div className="flex gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter stocks" className="input py-2 text-xs w-40" style={{ paddingLeft: 30 }} />
            </div>
            <select value={sector} onChange={(e) => setSector(e.target.value)} className="input py-2 text-xs w-44" aria-label="Sector">
              <option value="">All sectors</option>
              {sectors.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>

        {!data && <div className="p-5"><SkeletonRows rows={6} className="h-12" /></div>}
        {data && rows.length === 0 && (
          <EmptyState icon={<ScanSearch className="w-6 h-6" />} title="No stocks match this screen right now" hint="Try another screen or clear the filters." />
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-color)]">
                  <th className="px-5 py-2.5 font-semibold">Stock</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Price</th>
                  <th className="px-3 py-2.5 font-semibold text-right">1D</th>
                  <th className="px-3 py-2.5 font-semibold">RSI 14</th>
                  <th className="px-3 py-2.5 font-semibold text-right hidden md:table-cell">Vol vs 20D</th>
                  <th className="px-3 py-2.5 font-semibold hidden lg:table-cell">52W range</th>
                  <th className="px-3 py-2.5 font-semibold hidden sm:table-cell">60 days</th>
                  <th className="px-5 py-2.5 font-semibold hidden xl:table-cell">Also flagged</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.symbol} onClick={() => onSelectStock(r.symbol)} className="border-b border-[var(--border-color)] last:border-0 hover:bg-[var(--card-hover)] cursor-pointer transition-colors">
                    <td className="pl-4 pr-2 sm:px-5 py-3">
                      <div className="font-bold">{r.symbol}</div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[120px] sm:max-w-[220px]">{r.name} · {r.sector}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">₹{formatNumber(r.price)}</td>
                    <td className={`px-3 py-3 text-right font-bold tabular-nums ${r.change_pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(r.change_pct)}</td>
                    <td className="px-3 py-3"><RsiChip v={r.rsi} /></td>
                    <td className="px-3 py-3 text-right tabular-nums hidden md:table-cell">
                      {r.vol_ratio != null ? <span className={r.vol_ratio >= 2.5 ? 'font-bold text-[var(--warn)]' : ''}>{r.vol_ratio.toFixed(1)}×</span> : '—'}
                    </td>
                    <td className="px-3 py-3 hidden lg:table-cell"><RangeBar low={r.low_52w} high={r.high_52w} price={r.price} /></td>
                    <td className="px-3 py-3 hidden sm:table-cell">
                      <Sparkline data={r.closes} positive={r.closes[r.closes.length - 1] >= r.closes[0]} width={88} height={26} />
                    </td>
                    <td className="px-5 py-3 hidden xl:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {r.screens.filter((s) => s !== screen).slice(0, 3).map((s) => (
                          <span key={s} className="chip">{titles[s] ?? s}</span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <p className="text-[10px] text-[var(--text-muted)] flex items-start gap-1.5 px-5 py-3 border-t border-[var(--border-color)]">
            <Info className="w-3 h-3 shrink-0 mt-px" />
            <span>
              {data.universe}. {data.method} {data.source} Scanned {timeAgo(data.as_of)}. Technical signals describe price behaviour, not value; this is
              educational analysis, not investment advice.
            </span>
          </p>
        )}
      </div>
    </div>
  );
};
