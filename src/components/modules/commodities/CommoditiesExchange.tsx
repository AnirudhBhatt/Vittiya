import React, { useState } from 'react';
import { Flame, LineChart } from 'lucide-react';
import { api, type CommodityQuote } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber } from '../../../lib/format';
import { Change, ErrorState, LiveBadge, SectionHeader, Segmented, SkeletonRows, Sparkline } from '../../ui';

interface Props {
  onSelectSymbol: (symbol: string) => void;
}

const CATEGORIES = ['All', 'Energy', 'Precious Metals', 'Industrial Metals', 'Agriculture'] as const;
type Cat = (typeof CATEGORIES)[number];

/** Position of the last price inside the recent intraday range, 0–100. */
const rangePos = (c: CommodityQuote) =>
  c.range_low != null && c.range_high != null && c.range_high > c.range_low
    ? ((c.price - c.range_low) / (c.range_high - c.range_low)) * 100
    : 50;

export const CommoditiesExchange: React.FC<Props> = ({ onSelectSymbol }) => {
  const feed = useApi(() => api.commodities(), [], 60000);
  const [cat, setCat] = useState<Cat>('All');
  const items = (feed.data?.items ?? []).filter((c) => cat === 'All' || c.category === cat);
  const state = feed.data?.items.find((c) => c.id === 'brent')?.market_state;

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Flame className="w-5 h-5" />}
          title="Commodities"
          subtitle="Front-month futures for energy, metals and agriculture, with the Indian sectors each one feeds into"
          right={feed.data && <LiveBadge state={state} stale={feed.data.stale} updatedAt={feed.updatedAt} />}
        />
        <Segmented options={CATEGORIES} value={cat} onChange={setCat} />
      </div>

      {feed.error && !feed.data && <ErrorState message={`Commodity prices unavailable: ${feed.error}`} onRetry={feed.reload} />}
      {!feed.data && !feed.error && <SkeletonRows rows={4} className="h-40" />}

      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {items.map((c) => (
          <div key={c.id} className="groww-card p-5 space-y-4 flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold">{c.name}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">{c.unit} · {c.yf}</div>
              </div>
              <span className="chip">{c.category}</span>
            </div>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatNumber(c.price, 2, 'en-US')}</div>
                <Change value={c.change_pct} text={`${c.change_str} (${c.change_pct_str})`} className="text-sm" />
              </div>
              <Sparkline data={c.sparkline} positive={c.is_positive} width={110} height={40} />
            </div>
            {c.range_low != null && c.range_high != null && (
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono">
                  <span>{formatNumber(c.range_low, 2, 'en-US')}</span>
                  <span>Session range</span>
                  <span>{formatNumber(c.range_high, 2, 'en-US')}</span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--card-inner)] relative">
                  <div className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[var(--brand)]" style={{ left: `calc(${rangePos(c)}% - 5px)` }} />
                </div>
              </div>
            )}
            <div className="pt-3 border-t border-[var(--border-color)] mt-auto space-y-2">
              <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">Indian sectors exposed</div>
              <div className="flex flex-wrap gap-1.5">
                {c.exposure.map((e) => <span key={e} className="chip">{e}</span>)}
              </div>
              <button onClick={() => onSelectSymbol(c.yf)} className="btn-ghost text-xs w-full flex items-center justify-center gap-1.5">
                <LineChart className="w-3.5 h-3.5" /> Open chart
              </button>
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">Prices are front-month futures quoted in US dollars. Quotes may be delayed by the exchange.</p>
    </div>
  );
};
