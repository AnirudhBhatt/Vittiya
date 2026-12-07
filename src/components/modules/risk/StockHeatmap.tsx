import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, LayoutGrid, Layers } from 'lucide-react';
import { api, type HeatmapStock, type StockHeatmap as Data } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { useLightTheme } from '../../../hooks/useLightTheme';
import { heatColor, squarify } from '../../../lib/treemap';
import { formatNumber } from '../../../lib/format';
import { ErrorState, LiveBadge, Segmented, Skeleton, Sparkline } from '../../ui';

const INDEX_KEYS = ['nifty50', 'next50', 'midcap150', 'bank', 'it'] as const;
const INDEX_LABELS: Record<(typeof INDEX_KEYS)[number], string> = {
  nifty50: 'Nifty 50',
  next50: 'Next 50',
  midcap150: 'Midcap 150',
  bank: 'Bank',
  it: 'IT'
};
const SIZES = ['value', 'equal'] as const;
const SIZE_LABELS = { value: 'Size: value traded', equal: 'Equal size' };

const SECTOR_SHORT: Record<string, string> = {
  'Information Technology': 'IT',
  'Fast Moving Consumer Goods': 'FMCG',
  'Oil Gas & Consumable Fuels': 'Oil & Gas',
  'Automobile and Auto Components': 'Auto',
  'Capital Goods': 'Cap Goods',
  'Metals & Mining': 'Metals',
  'Financial Services': 'Financials',
  'Consumer Services': 'Cons Services',
  'Consumer Durables': 'Durables',
  'Construction Materials': 'Cement',
  'Media Entertainment & Publication': 'Media'
};
const short = (s: string) => SECTOR_SHORT[s] ?? s;
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

interface Props {
  onSelectSymbol: (symbol: string) => void;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const obs = new ResizeObserver(() => setWidth(el.clientWidth));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, width] as const;
}

export const Treemap: React.FC<{
  data: Data;
  fixedHeight?: number;
  size: (typeof SIZES)[number];
  focus: string | null;
  onFocus: (s: string | null) => void;
  onSelect: (s: string) => void;
}> = ({ data, size, focus, onFocus, onSelect, fixedHeight }) => {
  const light = useLightTheme();
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = fixedHeight ?? (width < 640 ? 540 : Math.round(Math.min(640, Math.max(480, width * 0.56))));
  const [hover, setHover] = useState<{ s: HeatmapStock; x: number; y: number } | null>(null);
  const weight = (s: HeatmapStock) => (size === 'equal' ? 1 : Math.max(s.value_traded, 0.5));

  const layout = useMemo(() => {
    if (!width) return [];
    const groups = new Map<string, HeatmapStock[]>();
    for (const s of data.items) groups.set(s.sector, [...(groups.get(s.sector) ?? []), s]);
    const sectors = [...groups.entries()].map(([name, items]) => ({ name, items, value: items.reduce((t, s) => t + weight(s), 0) }));
    const sectorPct = new Map(data.sectors.map((s) => [s.sector, s.change_pct]));
    return squarify(sectors, (g) => g.value, { x: 0, y: 0, w: width, h: height }).map((r) => {
      const header = r.h > 54 && r.w > 76 ? 20 : 0;
      const pad = 1.5;
      const tiles = squarify(r.item.items, weight, { x: r.x + pad, y: r.y + header + pad, w: r.w - pad * 2, h: r.h - header - pad * 2 });
      return { ...r, header, tiles, pct: sectorPct.get(r.item.name) ?? 0 };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, width, height, size]);

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }} onMouseLeave={() => setHover(null)}>
      {layout.map((sec) => {
        const dim = focus && focus !== sec.item.name;
        return (
          <div key={sec.item.name} className="absolute heat-sector" style={{ left: sec.x, top: sec.y, width: sec.w, height: sec.h, opacity: dim ? 0.22 : 1 }}>
            {sec.header > 0 && (
              <button
                type="button"
                onClick={() => onFocus(focus === sec.item.name ? null : sec.item.name)}
                className="absolute left-0 right-0 top-0 flex items-center justify-between gap-2 px-2 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                style={{ height: sec.header }}
              >
                <span className="truncate">{short(sec.item.name)}</span>
                <span className={`tabular-nums ${sec.pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(sec.pct)}</span>
              </button>
            )}
          </div>
        );
      })}
      {layout.flatMap((sec) =>
        sec.tiles.map((t) => {
          const s = t.item;
          const big = Math.min((t.w - 8) / (s.symbol.length * 0.7), t.h / 2.6);
          const fs = Math.max(8, Math.min(26, big));
          const showName = t.w > 30 && t.h > 20 && big >= 7.5;
          const showPct = t.w > 44 && t.h > 38;
          const showPrice = t.w > 96 && t.h > 78;
          const dim = focus && focus !== s.sector;
          return (
            <button
              key={s.symbol}
              type="button"
              aria-label={`${s.name} ${signed(s.change_pct)}`}
              onClick={() => onSelect(s.ticker ?? s.symbol)}
              onMouseMove={(e) => {
                const box = ref.current!.getBoundingClientRect();
                setHover({ s, x: e.clientX - box.left, y: e.clientY - box.top });
              }}
              className="heat-tile absolute flex flex-col items-center justify-center text-center overflow-hidden"
              style={{ left: t.x, top: t.y, width: Math.max(0, t.w - 1.5), height: Math.max(0, t.h - 1.5), background: heatColor(s.change_pct, light), opacity: dim ? 0.18 : 1 }}
            >
              {showName && (
                <span className="font-bold leading-none tracking-tight text-white drop-shadow-sm" style={{ fontSize: fs }}>
                  {s.symbol}
                </span>
              )}
              {showPct && (
                <span className="mt-1 font-semibold tabular-nums leading-none text-white/90" style={{ fontSize: Math.max(10, fs * 0.62) }}>
                  {signed(s.change_pct)}
                </span>
              )}
              {showPrice && <span className="mt-1 text-[10px] tabular-nums text-white/70">{s.price_prefix ?? '₹'}{formatNumber(s.price)}</span>}
            </button>
          );
        })
      )}
      {hover && <HoverCard s={hover.s} x={hover.x} y={hover.y} width={width} height={height} />}
      {!width && <Skeleton className="h-full w-full" />}
    </div>
  );
};

const HoverCard: React.FC<{ s: HeatmapStock; x: number; y: number; width: number; height: number }> = ({ s, x, y, width, height }) => {
  const W = 248;
  const left = x + 16 + W > width ? x - W - 16 : x + 16;
  const top = Math.min(Math.max(8, y - 40), height - 170);
  const up = s.change_pct >= 0;
  return (
    <div className="hover-card pointer-events-none absolute z-20 p-3.5 space-y-2" style={{ left: Math.max(4, left), top, width: W }}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold text-sm">{s.symbol}</div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">{s.name}</div>
        </div>
        <span className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-md ${up ? 'bg-[var(--up-soft)] text-up' : 'bg-[var(--down-soft)] text-down'}`}>{signed(s.change_pct)}</span>
      </div>
      <div className="flex items-end justify-between">
        <div className="text-xl font-bold tabular-nums tracking-tight">{s.price_prefix ?? '₹'}{formatNumber(s.price)}</div>
        <Sparkline data={s.sparkline} positive={up} width={96} height={30} />
      </div>
      <div className="flex justify-between text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-color)]">
        <span>{short(s.sector)}</span>
        <span>{s.note ?? `Traded ₹${formatNumber(s.value_traded, 0)} Cr`}</span>
      </div>
    </div>
  );
};

export const Legend: React.FC = () => {
  const light = useLightTheme();
  const steps = [-3, -2, -1, 0, 1, 2, 3];
  return (
    <div className="flex items-center gap-2 text-[10px] font-semibold text-[var(--text-muted)]">
      <div className="flex overflow-hidden rounded-md">
        {steps.map((v) => (
          <span key={v} className="w-6 sm:w-9 h-5 flex items-center justify-center text-white/90 tabular-nums" style={{ background: heatColor(v, light) }}>
            {v > 0 ? `+${v}` : v}%
          </span>
        ))}
      </div>
    </div>
  );
};

export const StockHeatmap: React.FC<Props> = ({ onSelectSymbol }) => {
  const [index, setIndex] = useState<(typeof INDEX_KEYS)[number]>('nifty50');
  const [size, setSize] = useState<(typeof SIZES)[number]>('value');
  const [focus, setFocus] = useState<string | null>(null);
  const [moverTab, setMoverTab] = useState<'Gainers' | 'Losers'>('Gainers');
  const res = useApi(() => api.stockHeatmap(index), [index], 60000);
  const data = res.data?.index === index ? res.data : null;

  useEffect(() => setFocus(null), [index]);

  const stats = useMemo(() => {
    if (!data) return null;
    const sorted = [...data.items].sort((a, b) => b.change_pct - a.change_pct);
    const moves = sorted.map((s) => s.change_pct);
    const median = moves.length ? moves[Math.floor(moves.length / 2)] : 0;
    return { sorted, median, best: data.sectors[0], worst: data.sectors[data.sectors.length - 1] };
  }, [data]);

  const total = data ? data.advancers + data.decliners + data.unchanged : 0;
  const movers = stats ? (moverTab === 'Gainers' ? stats.sorted.slice(0, 6) : [...stats.sorted].reverse().slice(0, 6)) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <Segmented options={INDEX_KEYS} value={index} onChange={setIndex} labels={INDEX_LABELS} />
        <div className="flex items-center gap-2 flex-wrap">
          <Segmented options={SIZES} value={size} onChange={setSize} labels={SIZE_LABELS} />
          {data && <LiveBadge state={data.market_state} updatedAt={res.updatedAt} />}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="stat-card">
          <div className="stat-label">Breadth</div>
          {data ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="stat-value text-up">{data.advancers}</span>
                <span className="text-[var(--text-muted)] text-sm">vs</span>
                <span className="stat-value text-down">{data.decliners}</span>
              </div>
              <div className="flex h-1.5 rounded-full overflow-hidden bg-[var(--card-inner)] mt-2">
                <div className="bg-[var(--up)] transition-all duration-700" style={{ width: `${(data.advancers / Math.max(1, total)) * 100}%` }} />
                <div className="bg-[var(--text-muted)] opacity-40" style={{ width: `${(data.unchanged / Math.max(1, total)) * 100}%` }} />
                <div className="bg-[var(--down)] flex-1" />
              </div>
            </>
          ) : (
            <Skeleton className="h-8 w-32" />
          )}
        </div>
        <div className="stat-card">
          <div className="stat-label">Median move</div>
          {stats ? <div className={`stat-value ${stats.median >= 0 ? 'text-up' : 'text-down'}`}>{signed(stats.median)}</div> : <Skeleton className="h-8 w-24" />}
          <div className="stat-sub">{data ? `${data.items.length} stocks in ${data.index_name}` : ' '}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Strongest sector</div>
          {stats?.best ? (
            <>
              <div className="stat-value text-up">{signed(stats.best.change_pct)}</div>
              <div className="stat-sub truncate">{stats.best.sector}</div>
            </>
          ) : <Skeleton className="h-8 w-24" />}
        </div>
        <div className="stat-card">
          <div className="stat-label">Weakest sector</div>
          {stats?.worst ? (
            <>
              <div className={`stat-value ${stats.worst.change_pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(stats.worst.change_pct)}</div>
              <div className="stat-sub truncate">{stats.worst.sector}</div>
            </>
          ) : <Skeleton className="h-8 w-24" />}
        </div>
      </div>

      {res.error && !data && <ErrorState message={`Heatmap data unavailable: ${res.error}`} onRetry={res.reload} />}

      <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-5">
        <div className="groww-card p-3 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-2 text-sm font-bold whitespace-nowrap">
              <LayoutGrid className="w-4 h-4 text-[var(--brand)]" />
              {data?.index_name ?? INDEX_LABELS[index]}
              {focus && (
                <button onClick={() => setFocus(null)} className="chip hover:text-[var(--text-primary)]">
                  {short(focus)} ✕
                </button>
              )}
            </div>
            <Legend />
          </div>
          <div className="rounded-xl overflow-hidden">
            {data ? (
              <Treemap data={data} size={size} focus={focus} onFocus={setFocus} onSelect={onSelectSymbol} />
            ) : (
              <Skeleton className="h-[520px] w-full" />
            )}
          </div>
          <p className="text-[10px] text-[var(--text-muted)] flex items-center gap-1.5 px-1">
            <Info className="w-3 h-3 shrink-0" />
            Colour shows today’s move. {size === 'value' ? (data?.size_basis ?? '') + '.' : 'Every stock gets the same area.'} {data?.source} Click a tile for the full chart, or a sector name to focus it.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 xl:grid-cols-1 gap-5 content-start">
          <div className="groww-card p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Layers className="w-4 h-4 text-[var(--brand)]" /> Sector strength
            </div>
            {!data && <Skeleton className="h-48 w-full" />}
            <div className="space-y-1">
              {data?.sectors.map((s) => {
                const max = Math.max(...data.sectors.map((x) => Math.abs(x.change_pct)), 0.5);
                const w = (Math.abs(s.change_pct) / max) * 50;
                const active = focus === s.sector;
                return (
                  <button
                    key={s.sector}
                    onClick={() => setFocus(active ? null : s.sector)}
                    className={`w-full grid grid-cols-[96px_1fr_52px] items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${active ? 'bg-[var(--brand-soft)]' : 'hover:bg-[var(--card-hover)]'}`}
                  >
                    <span className="text-[11px] font-semibold truncate" title={s.sector}>{short(s.sector)}</span>
                    <span className="relative h-2 rounded-full bg-[var(--card-inner)]">
                      <span className="absolute top-0 bottom-0 w-px bg-[var(--border-strong)] left-1/2" />
                      <span
                        className={`absolute top-0 bottom-0 rounded-full transition-all duration-700 ${s.change_pct >= 0 ? 'bg-[var(--up)]' : 'bg-[var(--down)]'}`}
                        style={s.change_pct >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }}
                      />
                    </span>
                    <span className={`text-[11px] font-bold tabular-nums text-right ${s.change_pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(s.change_pct)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="groww-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">Top movers</span>
              <Segmented options={['Gainers', 'Losers'] as const} value={moverTab} onChange={setMoverTab} />
            </div>
            {!data && <Skeleton className="h-40 w-full" />}
            <div className="divide-y divide-[var(--border-color)]">
              {movers.map((s) => (
                <button key={s.symbol} onClick={() => onSelectSymbol(s.symbol)} className="w-full flex items-center gap-3 py-2 text-left group">
                  <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${s.change_pct >= 0 ? 'bg-[var(--up-soft)] text-up' : 'bg-[var(--down-soft)] text-down'}`}>
                    {s.change_pct >= 0 ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold group-hover:text-[var(--brand)] transition-colors">{s.symbol}</span>
                    <span className="block text-[10px] text-[var(--text-muted)] truncate">{s.name}</span>
                  </span>
                  <Sparkline data={s.sparkline} positive={s.change_pct >= 0} width={56} height={22} />
                  <span className="text-right">
                    <span className="block text-xs font-semibold tabular-nums">₹{formatNumber(s.price)}</span>
                    <span className={`block text-[10px] font-bold tabular-nums ${s.change_pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(s.change_pct)}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
