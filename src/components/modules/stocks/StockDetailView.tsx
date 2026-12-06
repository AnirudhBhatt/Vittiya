import { logHistory } from '../../../lib/sync';
import React, { useMemo, useState } from 'react';
import { ArrowLeft, Calendar, ChevronRight, ExternalLink, Newspaper, Star, Trash2 } from 'lucide-react';
import { TradingViewChart } from '../../common/TradingViewChart';
import { TIMEFRAMES, type Timeframe } from '../../../lib/timeframes';
import { api, type StockDetail } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { usePersistentState } from '../../../hooks/usePersistentState';
import { compactNumber, currencySymbol, formatPrice, pct, timeAgo } from '../../../lib/format';
import { Change, ErrorState, LiveBadge, Modal, Segmented, Skeleton, SkeletonRows } from '../../ui';

interface StockDetailViewProps {
  symbol: string;
  onBack: () => void;
}

export interface SipPlan {
  id: string;
  symbol: string;
  name: string;
  monthly: number;
  years: number;
  expectedCagr: number;
  createdAt: number;
}

const RangeBar: React.FC<{ low?: number; high?: number; value?: number; currency: string; label: string }> = ({
  low,
  high,
  value,
  currency,
  label
}) => {
  const ok = low !== undefined && high !== undefined && value !== undefined && high > low;
  const pos = ok ? Math.min(100, Math.max(0, ((value! - low!) / (high! - low!)) * 100)) : 50;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
        <span>{label} low</span>
        <span>{label} high</span>
      </div>
      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-[var(--down)] via-[var(--warn)] to-[var(--up)] opacity-80">
        {ok && (
          <span
            className="absolute -top-1 w-3.5 h-3.5 rounded-full bg-[var(--text-primary)] border-2 border-[var(--card-bg)] shadow"
            style={{ left: `calc(${pos}% - 7px)` }}
          />
        )}
      </div>
      <div className="flex justify-between text-xs font-mono font-semibold tabular-nums">
        <span>{formatPrice(low, currency)}</span>
        <span>{formatPrice(high, currency)}</span>
      </div>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="card-inner p-3">
    <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">{label}</div>
    <div className="font-semibold text-sm mt-0.5 tabular-nums">{value}</div>
  </div>
);

function sipFutureValue(monthly: number, years: number, annualPct: number) {
  const n = Math.round(years * 12);
  const i = annualPct / 100 / 12;
  const fv = i === 0 ? monthly * n : monthly * ((Math.pow(1 + i, n) - 1) / i) * (1 + i);
  return { invested: monthly * n, fv };
}

const SipModal: React.FC<{ open: boolean; onClose: () => void; detail: StockDetail }> = ({ open, onClose, detail }) => {
  const [monthly, setMonthly] = useState(5000);
  const [years, setYears] = useState(10);
  const [plans, setPlans] = usePersistentState<SipPlan[]>('vittiya_sip_plans', []);
  const history = useApi(() => (open ? api.candles(detail.symbol, '5Y') : Promise.resolve(null)), [open, detail.symbol]);

  const cagr = useMemo(() => {
    const c = history.data?.candles;
    if (!c || c.length < 20) return undefined;
    const yrs = (c[c.length - 1].t - c[0].t) / (365.25 * 86400);
    if (yrs < 0.5) return undefined;
    return (Math.pow(c[c.length - 1].c / c[0].c, 1 / yrs) - 1) * 100;
  }, [history.data]);

  const scenarios = [
    { label: `Stock's own ${cagr !== undefined ? 'historical' : ''} CAGR`, rate: cagr },
    { label: 'Long-run Nifty-like 12%', rate: 12 },
    { label: 'Conservative 8%', rate: 8 }
  ];
  const ccy = detail.currency;
  const mine = plans.filter((p) => p.symbol === detail.symbol);

  return (
    <Modal open={open} onClose={onClose} title={`SIP planner · ${detail.symbol}`}>
      <div className="space-y-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Monthly amount ({currencySymbol(ccy)})</span>
            <input type="number" min={100} step={100} className="input" value={monthly} onChange={(e) => setMonthly(Math.max(0, Number(e.target.value)))} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Duration (years)</span>
            <input type="number" min={1} max={40} className="input" value={years} onChange={(e) => setYears(Math.min(40, Math.max(1, Number(e.target.value))))} />
          </label>
        </div>

        <div className="space-y-2">
          {history.loading && !history.data && <Skeleton className="h-14 w-full" />}
          {scenarios.map((s) =>
            s.rate === undefined ? null : (
              <div key={s.label} className="card-inner p-3 flex items-center justify-between">
                <div>
                  <div className="text-xs text-[var(--text-secondary)]">{s.label}</div>
                  <div className="text-xs font-mono">{pct(s.rate)} / yr</div>
                </div>
                <div className="text-right">
                  <div className="font-bold font-mono">{formatPrice(sipFutureValue(monthly, years, s.rate).fv, ccy, 0)}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    invested {formatPrice(sipFutureValue(monthly, years, s.rate).invested, ccy, 0)}
                  </div>
                </div>
              </div>
            )
          )}
          <p className="text-[11px] text-[var(--text-muted)]">
            Historical CAGR uses up to 5 years of weekly closes. Past returns do not guarantee future returns. This planner does not place orders.
          </p>
        </div>

        <button
          className="groww-btn-primary w-full"
          onClick={() => {
            logHistory('sip_plan', `SIP plan: ₹${monthly.toLocaleString('en-IN')}/month in ${detail.symbol} for ${years} years`, {
              symbol: detail.symbol,
              monthly,
              years,
              cagr
            });
            setPlans([
              {
                id: `${detail.symbol}-${Date.now()}`,
                symbol: detail.symbol,
                name: detail.name,
                monthly,
                years,
                expectedCagr: cagr ?? 12,
                createdAt: Date.now()
              },
              ...plans
            ]);
          }}
        >
          Save SIP plan
        </button>

        {mine.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">Your saved plans for {detail.symbol}</div>
            {mine.map((p) => (
              <div key={p.id} className="card-inner p-2.5 flex items-center justify-between text-xs">
                <span>
                  {formatPrice(p.monthly, ccy, 0)}/mo · {p.years} yrs · assumed {pct(p.expectedCagr, 1)}
                </span>
                <button aria-label="Delete plan" onClick={() => setPlans(plans.filter((x) => x.id !== p.id))} className="text-[var(--text-muted)] hover:text-[var(--down)]">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
};

export const StockDetailView: React.FC<StockDetailViewProps> = ({ symbol, onBack }) => {
  const clean = (symbol || 'NIFTY').toUpperCase().trim();
  const detail = useApi(() => api.stock(clean), [clean], 30000);
  const [tf, setTf] = useState<Timeframe>('1D');
  const [tab, setTab] = useState<'Overview' | 'News' | 'Dividends'>('Overview');
  const [sipOpen, setSipOpen] = useState(false);
  const [watchlist, setWatchlist] = usePersistentState<string[]>('vittiya_watchlist', []);
  const d = detail.data;
  const newsQuery = d ? (d.short_name || d.name || clean).replace(/\b(limited|ltd|inc\.?|corporation)\b/gi, '').trim() : '';
  const news = useApi(() => (newsQuery ? api.newsSearch(newsQuery, 10) : Promise.resolve({ items: [], stale: false })), [newsQuery]);
  const ccy = d?.currency ?? 'INR';
  const watched = watchlist.includes(clean);
  const isEquity = (d?.instrument_type ?? 'EQUITY') === 'EQUITY';

  if (detail.error && !d) {
    return (
      <div className="space-y-4">
        <button onClick={onBack} className="btn-ghost text-xs flex items-center gap-1.5"><ArrowLeft className="w-3.5 h-3.5" /> Back</button>
        <ErrorState message={`Could not load ${clean}: ${detail.error}. Check the symbol (NSE symbols like TATASTEEL, US tickers like AAPL).`} onRetry={detail.reload} />
      </div>
    );
  }

  return (
    <div className="space-y-5 fade-up">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={onBack} aria-label="Back to Explore" className="p-2.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-color)] hover:border-[var(--brand)]">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[var(--brand)] to-emerald-700 font-extrabold text-xs text-white flex items-center justify-center shrink-0">
            {clean.replace(/[^A-Z0-9]/g, '').slice(0, 3)}
          </div>
          <div className="min-w-0">
            {d ? (
              <h1 className="text-xl font-bold tracking-tight truncate">{d.name}</h1>
            ) : (
              <Skeleton className="h-6 w-56" />
            )}
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] mt-0.5">
              <span className="chip">{clean}</span>
              {d?.exchange && <span>{d.exchange}</span>}
              {d && <LiveBadge state={d.market_state} stale={d.stale} updatedAt={detail.updatedAt} />}
            </div>
          </div>
        </div>
        <button
          onClick={() => {
            if (!watched) logHistory('watchlist', `Added ${clean} to watchlist`, { symbol: clean, price: d?.price ?? null });
            setWatchlist(watched ? watchlist.filter((s) => s !== clean) : [clean, ...watchlist]);
          }}
          className={`btn-ghost text-xs flex items-center gap-1.5 ${watched ? 'text-[var(--warn)]' : ''}`}
          aria-pressed={watched}
        >
          <Star className={`w-3.5 h-3.5 ${watched ? 'fill-current' : ''}`} /> {watched ? 'In watchlist' : 'Add to watchlist'}
        </button>
      </div>

      {/* Price + chart */}
      <div className="groww-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            {d?.price !== undefined ? (
              <div className="text-3xl font-bold font-mono tabular-nums">{formatPrice(d.price, ccy)}</div>
            ) : (
              <Skeleton className="h-9 w-40" />
            )}
            {d?.change_pct !== undefined && (
              <div className="mt-1 text-sm">
                <Change value={d.change_pct} text={`${d.change_str} (${d.change_pct_str})`} />{' '}
                <span className="text-xs text-[var(--text-secondary)]">{d.market_state === 'OPEN' ? 'today' : 'at last close'}</span>
              </div>
            )}
          </div>
          <Segmented options={TIMEFRAMES} value={tf} onChange={setTf} />
        </div>

        <TradingViewChart symbol={clean} timeframe={tf} height={360} />

        {isEquity && d && (
          <button
            onClick={() => setSipOpen(true)}
            className="w-full card-inner p-4 flex items-center justify-between hover:border-[var(--brand)] transition-colors text-left"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-brand flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <div className="font-semibold text-sm">Plan a monthly SIP in {clean}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Project returns using this stock's own 5-year CAGR and save the plan</div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="groww-card p-5 sm:p-6 space-y-5">
        <Segmented options={['Overview', 'News', 'Dividends'] as const} value={tab} onChange={setTab} />

        {tab === 'Overview' && (
          d ? (
            <div className="space-y-6">
              <div className="grid sm:grid-cols-2 gap-6">
                <RangeBar label="Day" low={d.day_low} high={d.day_high} value={d.price} currency={ccy} />
                <RangeBar label="52-week" low={d.low_52w} high={d.high_52w} value={d.price} currency={ccy} />
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Prev close" value={formatPrice(d.prev_close, ccy)} />
                <Stat label="Volume" value={compactNumber(d.volume)} />
                <Stat label="Avg vol (50d)" value={compactNumber(d.avg_volume_50d)} />
                <Stat label="Volatility (1Y, ann.)" value={d.volatility_1y !== undefined && d.volatility_1y !== null ? `${d.volatility_1y}%` : '—'} />
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--text-secondary)] mb-2">Returns</div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                  {(['1W', '1M', '3M', '6M', '1Y'] as const).map((k) => (
                    <div key={k} className="card-inner p-3 text-center">
                      <div className="text-[10px] text-[var(--text-muted)] font-semibold">{k}</div>
                      <Change value={d.performance?.[k]} icon={false} className="text-sm" />
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Last trade {d.last_trade ? new Date(d.last_trade * 1000).toLocaleString() : '—'} · All figures computed from exchange prices; no estimated fundamentals are shown.
              </p>
            </div>
          ) : (
            <SkeletonRows rows={3} />
          )
        )}

        {tab === 'News' && (
          <div className="space-y-3">
            {news.loading && !news.data && <SkeletonRows rows={4} className="h-16" />}
            {news.data && news.data.items.length === 0 && (
              <p className="text-xs text-[var(--text-secondary)]">No recent headlines found for {newsQuery}.</p>
            )}
            {news.data?.items.map((n) => (
              <a
                key={n.id}
                href={n.link}
                target="_blank"
                rel="noopener noreferrer"
                className="block card-inner p-4 hover:border-[var(--brand)] transition-colors"
              >
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1.5"><Newspaper className="w-3.5 h-3.5" /> {n.source}</span>
                  <span>{timeAgo(n.published)}</span>
                </div>
                <p className="font-semibold text-sm mt-1.5 leading-snug">{n.title}</p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <span className={`chip ${n.sentimentScore >= 0 ? 'text-up' : 'text-down'}`}>
                    {n.sentimentLabel} {n.sentimentScore > 0 ? '+' : ''}{n.sentimentScore}
                  </span>
                  {n.connectionSummary && <span className="text-[11px] text-[var(--text-secondary)]">{n.connectionSummary}</span>}
                  <ExternalLink className="w-3 h-3 text-[var(--text-muted)] ml-auto" />
                </div>
              </a>
            ))}
          </div>
        )}

        {tab === 'Dividends' && (
          <div className="space-y-2">
            {d && d.dividends.length === 0 && <p className="text-xs text-[var(--text-secondary)]">No dividends recorded in the last 12 months.</p>}
            {d?.dividends.map((dv) => {
              const date = new Date(dv.date * 1000);
              return (
                <div key={dv.date} className="card-inner p-3 flex items-center justify-between text-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[var(--card-bg)] border border-[var(--border-color)] flex flex-col items-center justify-center">
                      <span className="font-bold">{date.getDate()}</span>
                      <span className="text-[10px] uppercase text-[var(--text-secondary)]">{date.toLocaleString([], { month: 'short' })}</span>
                    </div>
                    <div>
                      <div className="font-semibold">Dividend (ex-date)</div>
                      <div className="text-[11px] text-[var(--text-secondary)]">{date.getFullYear()}</div>
                    </div>
                  </div>
                  <div className="font-mono font-bold text-brand">{formatPrice(dv.amount, ccy)} / share</div>
                </div>
              );
            })}
            {d && d.dividends.length > 0 && d.price && (
              <p className="text-[11px] text-[var(--text-muted)]">
                Trailing dividend yield ≈ {((d.dividends.reduce((s, x) => s + (x.date * 1000 > Date.now() - 365 * 86400000 ? x.amount : 0), 0) / d.price) * 100).toFixed(2)}%
              </p>
            )}
          </div>
        )}
      </div>

      {d && <SipModal open={sipOpen} onClose={() => setSipOpen(false)} detail={d} />}
    </div>
  );
};
