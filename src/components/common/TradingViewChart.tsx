import React, { useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, type Candle } from '../../services/api';
import { useApi } from '../../hooks/useApi';
import { compactNumber, formatPrice } from '../../lib/format';
import { ErrorState, Segmented, Skeleton } from '../ui';

import type { Timeframe } from '../../lib/timeframes';

interface ChartProps {
  symbol: string;
  timeframe: Timeframe;
  height?: number;
  showIndicators?: boolean;
}

interface Row {
  t: number;
  label: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  range: [number, number];
  up: boolean;
  sma20?: number;
  sma50?: number;
  rsi?: number;
}

function sma(values: number[], n: number, i: number): number | undefined {
  if (i + 1 < n) return undefined;
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) s += values[k];
  return s / n;
}

/** Wilder's RSI(14) */
function rsiSeries(closes: number[], n = 14): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(closes.length).fill(undefined);
  if (closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    gain += Math.max(d, 0);
    loss += Math.max(-d, 0);
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function labelFor(ts: number, tf: Timeframe): string {
  const d = new Date(ts * 1000);
  if (tf === '1D') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (tf === '1W') return d.toLocaleString([], { weekday: 'short', hour: '2-digit' });
  if (tf === '5Y') return d.toLocaleDateString([], { month: 'short', year: '2-digit' });
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

function buildRows(candles: Candle[], tf: Timeframe): Row[] {
  const closes = candles.map((c) => c.c);
  const rsi = rsiSeries(closes);
  return candles.map((c, i) => ({
    t: c.t,
    label: labelFor(c.t, tf),
    o: c.o,
    h: c.h,
    l: c.l,
    c: c.c,
    v: c.v,
    range: [c.l, c.h],
    up: c.c >= c.o,
    sma20: sma(closes, 20, i),
    sma50: sma(closes, 50, i),
    rsi: rsi[i]
  }));
}

// Draws a candle (wick + body) inside the bar slot Recharts gives us for [low, high]
const CandleShape = (props: unknown) => {
  const { x, y, width, height, payload } = props as { x: number; y: number; width: number; height: number; payload: Row };
  if (!payload || height === undefined) return null;
  const { o, c, h, l, up } = payload;
  const span = h - l || 1;
  const scale = height / span;
  const bodyTop = y + (h - Math.max(o, c)) * scale;
  const bodyH = Math.max(1, Math.abs(o - c) * scale);
  const color = up ? 'var(--up)' : 'var(--down)';
  const cx = x + width / 2;
  const bw = Math.max(1.5, Math.min(width * 0.7, 12));
  return (
    <g>
      <line x1={cx} x2={cx} y1={y} y2={y + height} stroke={color} strokeWidth={1} />
      <rect x={cx - bw / 2} y={bodyTop} width={bw} height={bodyH} fill={color} rx={1} />
    </g>
  );
};

const ChartTooltip: React.FC<{ active?: boolean; payload?: { payload: Row }[]; currency: string }> = ({ active, payload, currency }) => {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div className="groww-card px-3 py-2 text-[11px] font-mono space-y-0.5">
      <div className="text-[var(--text-secondary)]">{new Date(r.t * 1000).toLocaleString()}</div>
      <div>O {formatPrice(r.o, currency)} · H {formatPrice(r.h, currency)}</div>
      <div>L {formatPrice(r.l, currency)} · C <b>{formatPrice(r.c, currency)}</b></div>
      <div className="text-[var(--text-secondary)]">Vol {compactNumber(r.v)}</div>
      {r.rsi !== undefined && <div className="text-[var(--text-secondary)]">RSI {r.rsi.toFixed(1)}</div>}
    </div>
  );
};

export const TradingViewChart: React.FC<ChartProps> = ({ symbol, timeframe, height = 420, showIndicators = true }) => {
  const series = useApi(() => api.candles(symbol, timeframe), [symbol, timeframe], timeframe === '1D' ? 60000 : undefined);
  const [mode, setMode] = useState<'Candles' | 'Line'>('Candles');
  const [overlay, setOverlay] = useState<'MA' | 'None'>('MA');

  const rows = useMemo(() => buildRows(series.data?.candles ?? [], timeframe), [series.data, timeframe]);
  const currency = series.data?.currency ?? 'INR';
  const lastRsi = [...rows].reverse().find((r) => r.rsi !== undefined)?.rsi;
  // 1D is measured from yesterday's close, like the day change in the quote; longer ranges from the first close shown.
  const prevClose = timeframe === '1D' ? series.data?.quote?.prev_close ?? undefined : undefined;
  const first = prevClose ?? rows[0]?.c;
  const last = rows[rows.length - 1]?.c;
  const periodChange = first && last ? ((last - first) / first) * 100 : undefined;
  const [lo, hi] = rows.length
    ? [Math.min(...rows.map((r) => r.l), prevClose ?? Infinity), Math.max(...rows.map((r) => r.h), prevClose ?? -Infinity)]
    : [0, 0];
  const pad = (hi - lo) * 0.06 || 1;

  if (series.error && !series.data) return <ErrorState message={`Chart unavailable: ${series.error}`} onRetry={series.reload} />;
  if (!series.data) return <Skeleton className="w-full" />;
  if (rows.length === 0) return <ErrorState message="No price history returned for this period." onRetry={series.reload} />;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 text-[var(--text-secondary)]">
          <span>
            {timeframe === '1D' ? 'Since previous close' : `${timeframe} change`}{' '}
            <b className={periodChange !== undefined && periodChange >= 0 ? 'text-up' : 'text-down'}>
              {periodChange !== undefined ? `${periodChange >= 0 ? '+' : ''}${periodChange.toFixed(2)}%` : '—'}
            </b>
          </span>
          <span>Interval {series.data.interval}</span>
          {series.data.stale && <span className="chip" style={{ color: 'var(--warn)' }}>cached</span>}
        </div>
        <div className="flex items-center gap-2">
          <Segmented options={['Candles', 'Line'] as const} value={mode} onChange={setMode} />
          {showIndicators && <Segmented options={['MA', 'None'] as const} value={overlay} onChange={setOverlay} labels={{ MA: 'SMA 20/50', None: 'No overlay' }} />}
        </div>
      </div>

      <div style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" vertical={false} />
            <XAxis dataKey="label" stroke="var(--text-muted)" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} minTickGap={40} />
            <YAxis
              yAxisId="price"
              domain={[lo - pad, hi + pad]}
              orientation="right"
              stroke="var(--text-muted)"
              tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
              tickFormatter={(v: number) => v.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: v > 1000 ? 0 : 2 })}
              width={64}
            />
            <YAxis yAxisId="vol" hide domain={[0, (dataMax: number) => dataMax * 4]} />
            <Tooltip content={<ChartTooltip currency={currency} />} cursor={{ stroke: 'var(--border-strong)' }} />
            <Bar yAxisId="vol" dataKey="v" fill="var(--text-muted)" opacity={0.18} isAnimationActive={false} />
            {timeframe === '1D' && series.data.quote?.prev_close && (
              <ReferenceLine yAxisId="price" y={series.data.quote.prev_close} stroke="var(--text-muted)" strokeDasharray="4 4" />
            )}
            {mode === 'Candles' ? (
              <Bar yAxisId="price" dataKey="range" shape={CandleShape} isAnimationActive={false} />
            ) : (
              <Line yAxisId="price" type="monotone" dataKey="c" stroke="var(--brand)" strokeWidth={2} dot={false} isAnimationActive={false} />
            )}
            {showIndicators && overlay === 'MA' && (
              <>
                <Line yAxisId="price" dataKey="sma20" stroke="#F5B544" strokeWidth={1.4} dot={false} isAnimationActive={false} connectNulls />
                <Line yAxisId="price" dataKey="sma50" stroke="#818CF8" strokeWidth={1.4} dot={false} isAnimationActive={false} connectNulls />
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {showIndicators && (
        <div className="h-24 w-full">
          <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)] px-1">
            <span>RSI (14, Wilder)</span>
            {lastRsi === undefined && <span>Needs at least 15 candles in this range</span>}
            {lastRsi !== undefined && (
              <span className={lastRsi > 70 ? 'text-down font-bold' : lastRsi < 30 ? 'text-up font-bold' : 'font-bold'}>
                {lastRsi.toFixed(1)} · {lastRsi > 70 ? 'overbought' : lastRsi < 30 ? 'oversold' : 'neutral'}
              </span>
            )}
          </div>
          <ResponsiveContainer width="100%" height="85%">
            <ComposedChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <XAxis dataKey="label" hide />
              <YAxis domain={[0, 100]} ticks={[30, 70]} orientation="right" width={64} tick={{ fontSize: 9, fill: 'var(--text-muted)' }} stroke="var(--text-muted)" />
              <ReferenceLine y={70} stroke="var(--down)" strokeDasharray="3 3" opacity={0.5} />
              <ReferenceLine y={30} stroke="var(--up)" strokeDasharray="3 3" opacity={0.5} />
              <Line dataKey="rsi" stroke="var(--brand)" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-[10px] text-[var(--text-muted)]">
        Source: Yahoo Finance via VITTIYA API · NSE quotes may be delayed by up to 15 minutes. SMA and RSI are computed from the candles shown.
      </p>
    </div>
  );
};
