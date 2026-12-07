import React from 'react';
import { BarChart2, ChevronRight, Flame, Globe, LayoutGrid, Network, Newspaper, Rocket, Sparkles } from 'lucide-react';
import { Treemap } from '../risk/StockHeatmap';
import { api, type NewsArticle } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber, formatPrice, timeAgo } from '../../../lib/format';
import { Change, ErrorState, LiveBadge, Skeleton, SkeletonRows, Sparkline } from '../../ui';

interface Props {
  onNavigateTab: (tabKey: string) => void;
  onSelectStock: (symbol: string) => void;
  news: NewsArticle[];
}

const Panel: React.FC<{
  icon: React.ReactNode;
  title: string;
  badge?: React.ReactNode;
  action: string;
  onAction: () => void;
  children: React.ReactNode;
}> = ({ icon, title, badge, action, onAction, children }) => (
  <section className="groww-card p-5 flex flex-col gap-4">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        {icon}
        <h3 className="font-bold text-sm">{title}</h3>
      </div>
      {badge}
    </div>
    <div className="flex-1">{children}</div>
    <button onClick={onAction} className="btn-ghost text-xs w-full flex items-center justify-center gap-1">
      {action} <ChevronRight className="w-3.5 h-3.5" />
    </button>
  </section>
);

export const ExecutiveMasterDashboard: React.FC<Props> = ({ onNavigateTab, onSelectStock, news }) => {
  const overview = useApi(() => api.overview(), [], 60000);
  const commodities = useApi(() => api.commodities(), [], 120000);
  const ipos = useApi(() => api.ipos(), []);
  const scenarios = useApi(() => api.liveScenarios(), [], 300000);
  const heat = useApi(() => api.stockHeatmap('nifty50'), [], 60000);

  const o = overview.data;
  const nifty = o?.indices.find((i) => i.label === 'NIFTY 50');
  const breadthPct = o ? (o.breadth.advances / Math.max(1, o.breadth.total)) * 100 : 50;
  const openIpos = (ipos.data?.items ?? []).filter((i) => i.status === 'ACTIVE' || i.status === 'UPCOMING').slice(0, 4);
  const topNews = news.filter((n) => n.impactSeverity !== 'LOW').slice(0, 4);

  return (
    <div className="space-y-6 fade-up">
      <section className="page-hero">
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="eyebrow">
              <Sparkles className="w-3.5 h-3.5" /> Market intelligence terminal
            </div>
            <h1 className="text-2xl sm:text-[2.1rem] leading-tight font-extrabold tracking-[-0.03em]">
              {nifty ? (
                <>
                  Nifty 50 at <span className="font-mono">{formatNumber(nifty.price)}</span>{' '}
                  <Change value={nifty.change_pct} text={nifty.change_pct_str} className="text-xl" />
                </>
              ) : (
                'Indian & global markets, news and macro risk in one place'
              )}
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              {o
                ? `${o.breadth.advances} of ${o.breadth.total} Nifty stocks advanced. Strongest sector: ${o.sectors[0]?.name} (${o.sectors[0]?.change_pct >= 0 ? '+' : ''}${o.sectors[0]?.change_pct}%), weakest: ${o.sectors[o.sectors.length - 1]?.name} (${o.sectors[o.sectors.length - 1]?.change_pct}%).`
                : 'Loading live market breadth…'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => onNavigateTab('dashboard')} className="groww-btn-primary text-sm flex items-center gap-1.5">
              <BarChart2 className="w-4 h-4" /> Explore stocks
            </button>
            <button onClick={() => onNavigateTab('chat')} className="btn-ghost text-sm">Ask the assistant</button>
          </div>
        </div>
        {o && (
          <div className="relative mt-5">
            <div className="flex justify-between text-[11px] text-[var(--text-secondary)] mb-1">
              <span className="text-up font-semibold">{o.breadth.advances} advancing</span>
              <span className="text-down font-semibold">{o.breadth.declines} declining</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--down)]/70 overflow-hidden">
              <div className="h-full bg-[var(--up)] transition-all" style={{ width: `${breadthPct}%` }} />
            </div>
          </div>
        )}
      </section>

      {overview.error && !o && <ErrorState message={`Market data unavailable: ${overview.error}`} onRetry={overview.reload} />}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {(o?.indices ?? Array.from({ length: 6 })).map((idx, i) =>
          idx ? (
            <button
              key={idx.label}
              onClick={() => onSelectStock(idx.yf_symbol)}
              className="groww-card groww-card-hover p-4 text-left space-y-1"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{idx.label}</div>
              <div className="font-mono font-bold tabular-nums">{formatNumber(idx.price)}</div>
              <div className="flex items-center justify-between">
                <Change value={idx.change_pct} text={idx.change_pct_str} className="text-xs" />
                <Sparkline data={idx.sparkline} positive={idx.is_positive} width={54} height={20} />
              </div>
            </button>
          ) : (
            <Skeleton key={i} className="h-24 w-full" />
          )
        )}
      </div>

      <section className="groww-card p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-brand" />
            <h3 className="font-bold text-sm">Nifty 50 heatmap</h3>
            <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">Sized by value traded, coloured by today’s move</span>
          </div>
          <button onClick={() => onNavigateTab('heatmap')} className="btn-ghost text-xs flex items-center gap-1">
            Full heatmap <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="rounded-xl overflow-hidden">
          {heat.data ? (
            <Treemap data={heat.data} size="value" focus={null} onFocus={() => onNavigateTab('heatmap')} onSelect={onSelectStock} fixedHeight={320} />
          ) : (
            <Skeleton className="h-[320px] w-full" />
          )}
        </div>
      </section>

      <div className="grid md:grid-cols-2 2xl:grid-cols-3 gap-6">
        <Panel
          icon={<BarChart2 className="w-4 h-4 text-brand" />}
          title="Nifty 50 movers"
          badge={o && <LiveBadge state={o.indices[0]?.market_state} stale={o.stale} />}
          action="Open Explore Stocks"
          onAction={() => onNavigateTab('dashboard')}
        >
          {!o ? (
            <SkeletonRows rows={4} className="h-11" />
          ) : (
            <div className="space-y-1.5">
              {[...o.gainers.slice(0, 3), ...o.losers.slice(0, 2)].map((s) => (
                <button key={s.symbol} onClick={() => onSelectStock(s.symbol)} className="w-full card-inner px-3 py-2 flex items-center justify-between hover:border-[var(--brand)] transition-colors">
                  <div className="text-left">
                    <div className="text-sm font-semibold">{s.symbol}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{s.sector}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-mono tabular-nums">{formatPrice(s.price)}</div>
                    <Change value={s.change_pct} text={s.change_pct_str} icon={false} className="text-[11px]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          icon={<Network className="w-4 h-4 text-indigo-400" />}
          title="Scenarios from today's headlines"
          action="Open Causal DAG"
          onAction={() => onNavigateTab('causal')}
        >
          {scenarios.loading && !scenarios.data && <SkeletonRows rows={3} className="h-16" />}
          {scenarios.data?.scenarios.length === 0 && (
            <p className="text-xs text-[var(--text-secondary)]">No macro-moving headlines detected right now.</p>
          )}
          <div className="space-y-2">
            {scenarios.data?.scenarios.slice(0, 3).map((s) => (
              <div key={s.headline} className="card-inner p-3 space-y-1.5">
                <p className="text-xs font-semibold leading-snug line-clamp-2">{s.headline}</p>
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  {s.simulation.winners?.slice(0, 2).map((w) => (
                    <span key={w.id} className="chip text-up">▲ {w.label.split(' (')[0]}</span>
                  ))}
                  {s.simulation.losers?.slice(0, 2).map((w) => (
                    <span key={w.id} className="chip text-down">▼ {w.label.split(' (')[0]}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          icon={<Flame className="w-4 h-4 text-orange-400" />}
          title="Commodities"
          badge={commodities.data && <LiveBadge state={commodities.data.items[0]?.market_state} stale={commodities.data.stale} />}
          action="Open Commodities"
          onAction={() => onNavigateTab('commodities')}
        >
          {!commodities.data ? (
            <SkeletonRows rows={4} className="h-10" />
          ) : (
            <div className="space-y-1.5">
              {commodities.data.items.filter((c) => ['brent', 'gold', 'silver', 'natgas', 'copper'].includes(c.id)).map((c) => (
                <div key={c.id} className="card-inner px-3 py-2 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold">{c.name}</div>
                    <div className="text-[10px] text-[var(--text-secondary)]">{c.unit}</div>
                  </div>
                  <Sparkline data={c.sparkline} positive={c.is_positive} width={60} height={22} />
                  <div className="text-right">
                    <div className="text-sm font-mono tabular-nums">{formatNumber(c.price, 2, 'en-US')}</div>
                    <Change value={c.change_pct} text={c.change_pct_str} icon={false} className="text-[11px]" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          icon={<Rocket className="w-4 h-4 text-amber-400" />}
          title="IPO pipeline"
          badge={ipos.data && (
            <span className="chip">
              {ipos.data.source !== 'live' ? 'Unavailable' : ipos.data.as_of ? `Updated ${timeAgo(Date.parse(ipos.data.as_of) / 1000)}` : 'Live feed'}
            </span>
          )}
          action="Open IPOs"
          onAction={() => onNavigateTab('ipos')}
        >
          {!ipos.data ? (
            <SkeletonRows rows={3} className="h-12" />
          ) : ipos.data.source !== 'live' ? (
            <p className="text-xs text-[var(--text-secondary)]">{ipos.data.notice ?? 'The IPO feed is unavailable right now.'}</p>
          ) : openIpos.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No open or upcoming IPOs.</p>
          ) : (
            <div className="space-y-1.5">
              {openIpos.map((i) => (
                <div key={i.id} className="card-inner px-3 py-2 flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{i.companyName}</div>
                    <div className="text-[10px] text-[var(--text-secondary)]">{i.category} · {i.priceBand ?? 'Price TBA'}</div>
                  </div>
                  <span className={`chip ${i.gmp?.startsWith('-') ? 'text-down' : 'text-up'}`}>GMP {i.gmpPercentage ?? '—'}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          icon={<Newspaper className="w-4 h-4 text-cyan-400" />}
          title="High-impact news"
          action="Open News Radar"
          onAction={() => onNavigateTab('news')}
        >
          {topNews.length === 0 ? (
            <SkeletonRows rows={3} className="h-12" />
          ) : (
            <div className="space-y-2">
              {topNews.map((n) => (
                <a key={n.id} href={n.link} target="_blank" rel="noopener noreferrer" className="block card-inner p-3 hover:border-[var(--brand)] transition-colors">
                  <div className="text-[10px] text-[var(--text-secondary)] flex justify-between">
                    <span>{n.source}</span>
                    <span>{timeAgo(n.published)}</span>
                  </div>
                  <p className="text-xs font-semibold leading-snug line-clamp-2 mt-1">{n.title}</p>
                </a>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          icon={<Globe className="w-4 h-4 text-sky-400" />}
          title="Sector performance (Nifty 50)"
          action="Open Global Heatmap"
          onAction={() => onNavigateTab('heatmap')}
        >
          {!o ? (
            <SkeletonRows rows={5} className="h-6" />
          ) : (
            <div className="space-y-1.5">
              {o.sectors.slice(0, 8).map((s) => {
                const w = Math.min(100, Math.abs(s.change_pct) * 25);
                return (
                  <div key={s.name} className="flex items-center gap-2 text-xs">
                    <span className="w-28 truncate text-[var(--text-secondary)]">{s.name}</span>
                    <div className="flex-1 h-2 rounded-full bg-[var(--card-inner)] overflow-hidden">
                      <div className={`h-full ${s.change_pct >= 0 ? 'bg-[var(--up)]' : 'bg-[var(--down)]'}`} style={{ width: `${Math.max(3, w)}%` }} />
                    </div>
                    <span className={`w-14 text-right font-mono tabular-nums ${s.change_pct >= 0 ? 'text-up' : 'text-down'}`}>
                      {s.change_pct >= 0 ? '+' : ''}{s.change_pct.toFixed(2)}%
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};
