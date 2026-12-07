import React, { useMemo, useState } from 'react';
import { AlertTriangle, BookmarkCheck, BookmarkPlus, ExternalLink, Rocket, Search } from 'lucide-react';
import { api, type IPO } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { usePersistentState } from '../../../hooks/usePersistentState';
import { timeAgo } from '../../../lib/format';
import { logHistory } from '../../../lib/sync';
import { EmptyState, ErrorState, SectionHeader, Segmented, SkeletonRows } from '../../ui';

const PAGE = 60;
const STATUS_TABS = ['Open', 'Upcoming', 'Closed', 'Listed', 'My applications'] as const;
type StatusTab = (typeof STATUS_TABS)[number];
const STATUS_MAP: Record<Exclude<StatusTab, 'My applications'>, IPO['status']> = {
  Open: 'ACTIVE',
  Upcoming: 'UPCOMING',
  Closed: 'CLOSED',
  Listed: 'LISTED'
};

const signalTone = (s: string) =>
  s === 'STRONG DEMAND' || s === 'POSITIVE' ? 'text-up' : s === 'WEAK' ? 'text-down' : '';

const Field: React.FC<{ label: string; value?: string | null }> = ({ label, value }) => (
  <div className="card-inner p-3">
    <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">{label}</div>
    <div className="text-sm font-semibold mt-0.5">{value || '—'}</div>
  </div>
);

type Headlines = { items: { id: string; title: string; link: string; source: string; published: number | null }[] } | null;

const IpoHeadlines: React.FC<{ data: Headlines; count: number; title?: string }> = ({ data, count, title = 'Latest IPO headlines' }) => (
  <div className="groww-card p-5 space-y-3">
    <h3 className="font-bold text-sm">{title}</h3>
    {!data && <SkeletonRows rows={3} className="h-10" />}
    {data && data.items.length === 0 && <p className="text-xs text-[var(--text-muted)]">No IPO headlines in the last two weeks.</p>}
    {data?.items.slice(0, count).map((n) => (
      <a key={n.id} href={n.link} target="_blank" rel="noopener noreferrer" className="block text-xs hover:text-brand">
        <span className="font-semibold leading-snug">{n.title}</span>
        <span className="text-[var(--text-muted)]"> · {n.source} · {timeAgo(n.published)}</span>
      </a>
    ))}
  </div>
);

export const IPOsHub: React.FC = () => {
  const feed = useApi(() => api.ipos(), []);
  const news = useApi(() => api.newsSearch('IPO GMP subscription', 12), []);
  const [status, setStatus] = useState<StatusTab>('Open');
  const [board, setBoard] = useState<'All' | 'Mainboard' | 'SME'>('All');
  const [applied, setApplied] = usePersistentState<string[]>('vittiya_applied_ipos', []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);

  const all = useMemo(() => feed.data?.items ?? [], [feed.data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of STATUS_TABS) {
      c[t] = all.filter(
        (i) =>
          (board === 'All' || i.category === board) &&
          (t === 'My applications' ? applied.includes(i.id) : i.status === STATUS_MAP[t])
      ).length;
    }
    return c;
  }, [all, board, applied]);

  const ql = query.trim().toLowerCase();
  const matches = all.filter(
    (i) =>
      (board === 'All' || i.category === board) &&
      (ql
        ? `${i.companyName} ${i.symbol ?? ''} ${i.sector ?? ''}`.toLowerCase().includes(ql)
        : status === 'My applications' ? applied.includes(i.id) : i.status === STATUS_MAP[status])
  );
  const list = matches.slice(0, shown);
  const selected = list.find((i) => i.id === selectedId) ?? list[0] ?? null;
  const isApplied = (id: string) => applied.includes(id);
  const toggleApplied = (ipo: IPO) => {
    if (isApplied(ipo.id)) setApplied(applied.filter((x) => x !== ipo.id));
    else {
      setApplied([...applied, ipo.id]);
      logHistory('ipo_tracked', `Tracked ${ipo.companyName} IPO as applied`, { id: ipo.id, priceBand: ipo.priceBand, gmp: ipo.gmp });
    }
  };

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Rocket className="w-5 h-5" />}
          title="IPOs Hub"
          subtitle={`Mainboard and SME issues with grey market premium (GMP), subscription and listing data${feed.data?.as_of ? ` · fetched ${timeAgo(Date.parse(feed.data.as_of) / 1000)}` : ''}`}
          right={
            feed.data?.attribution && (
              <a href={feed.data.attribution.url} target="_blank" rel="noopener noreferrer" className="chip hover:text-brand">
                {feed.data.attribution.label} <ExternalLink className="w-3 h-3" />
              </a>
            )
          }
        />
        {feed.data?.notice && feed.data.source === 'live' && (
          <div className="flex items-start gap-2 text-xs p-3 rounded-xl border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)]">
            <AlertTriangle className="w-4 h-4 text-[var(--warn)] shrink-0" />
            <span>
              {feed.data.notice}
            </span>
          </div>
        )}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="seg overflow-x-auto scrollbar-none">
            {STATUS_TABS.map((t) => (
              <button key={t} aria-pressed={!ql && status === t} onClick={() => { setStatus(t); setQuery(''); setShown(PAGE); }}>
                {t} <span className="opacity-60">{counts[t] ?? 0}</span>
              </button>
            ))}
          </div>
          <Segmented options={['All', 'Mainboard', 'SME'] as const} value={board} onChange={(b) => { setBoard(b); setShown(PAGE); }} />
        </div>
        <label className="relative block">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            className="input w-full pl-9"
            placeholder={`Search all ${all.length ? all.length.toLocaleString('en-IN') + ' ' : ''}IPOs by company, symbol or sector`}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
            aria-label="Search IPOs"
          />
        </label>
      </div>

      {feed.error && !feed.data && <ErrorState message={`IPO data unavailable: ${feed.error}`} onRetry={feed.reload} />}
      {!feed.data && !feed.error && <SkeletonRows rows={5} className="h-16" />}

      {feed.data && feed.data.source !== 'live' && (
        <div className="grid lg:grid-cols-5 gap-5">
          <div className="lg:col-span-2">
            <ErrorState message={feed.data.notice ?? 'Live IPO data is unavailable right now.'} onRetry={feed.reload} />
          </div>
          <div className="lg:col-span-3">
            <IpoHeadlines data={news.data} count={10} />
          </div>
        </div>
      )}

      {feed.data?.source === 'live' && (
        <div className="grid lg:grid-cols-5 gap-5">
          <div className="lg:col-span-3 groww-card p-3 max-h-[680px] overflow-y-auto">
            {list.length === 0 ? (
              <EmptyState
                title={ql ? `No IPOs match “${query}”` : status === 'My applications' ? 'No applications tracked yet' : `No ${status.toLowerCase()} IPOs`}
                hint={status === 'My applications' ? 'Use “Track as applied” on any IPO to keep your own list here.' : 'Try another board or status.'}
              />
            ) : (
              <table className="w-full text-sm">
                <thead className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Company</th>
                    <th className="text-left font-semibold px-2 py-2 hidden sm:table-cell">Dates</th>
                    <th className="text-right font-semibold px-2 py-2">GMP</th>
                    <th className="text-right font-semibold px-3 py-2">Subs.</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((i) => (
                    <tr
                      key={i.id}
                      onClick={() => setSelectedId(i.id)}
                      className={`cursor-pointer border-t border-[var(--border-color)] transition-colors ${selected?.id === i.id ? 'bg-[var(--brand-soft)]' : 'hover:bg-[var(--card-hover)]'}`}
                    >
                      <td className="px-3 py-3">
                        <div className="font-semibold flex items-center gap-1.5">
                          {i.companyName}
                          {isApplied(i.id) && <BookmarkCheck className="w-3.5 h-3.5 text-brand" />}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] flex gap-1.5 items-center mt-0.5">
                          <span className="chip">{i.category}</span>
                          {i.priceBand ?? 'Price TBA'}
                          {i.isLastDay && <span className="chip text-down">Closes today</span>}
                        </div>
                      </td>
                      <td className="px-2 py-3 text-[11px] text-[var(--text-secondary)] hidden sm:table-cell">{i.biddingDates ?? '—'}</td>
                      <td className={`px-2 py-3 text-right font-mono text-xs ${i.gmp?.startsWith('-') ? 'text-down' : i.gmp ? 'text-up' : ''}`}>
                        {i.gmp ?? '—'}
                        <div className="text-[10px] opacity-80">{i.gmpPercentage ?? ''}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs">{i.subscriptionTimes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {matches.length > list.length && (
              <button className="btn-ghost w-full text-xs mt-2" onClick={() => setShown(shown + PAGE)}>
                Show more ({(matches.length - list.length).toLocaleString('en-IN')} remaining)
              </button>
            )}
          </div>

          <div className="lg:col-span-2 space-y-5">
            {selected && (
              <div className="groww-card p-5 space-y-4 fade-up" key={selected.id}>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="chip">{selected.category}</span>
                    <span className={`chip ${signalTone(selected.signal)}`}>{selected.signal}</span>
                  </div>
                  <h3 className="text-lg font-bold mt-2">{selected.companyName}</h3>
                  {selected.sector && <p className="text-xs text-[var(--text-secondary)]">{selected.sector}</p>}
                  {selected.causalSectorImpact && <p className="text-xs text-[var(--text-secondary)] mt-1">{selected.causalSectorImpact}</p>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Price band" value={selected.priceBand} />
                  <Field label="Lot size" value={selected.lotSize} />
                  <Field label="Min. investment" value={selected.minInvestment} />
                  <Field label="Issue size" value={selected.issueSize} />
                  <Field label="GMP" value={selected.gmp ? `${selected.gmp} (${selected.gmpPercentage ?? ''})` : null} />
                  <Field label="Est. listing" value={selected.estListingPrice} />
                  <Field label="Subscription" value={selected.subscriptionTimes} />
                  <Field label="Bidding" value={selected.biddingDates} />
                  {selected.allotmentDate && <Field label="Allotment" value={selected.allotmentDate} />}
                  {selected.listingDate && <Field label="Listing" value={selected.listingDate} />}
                  {selected.listingReturns && <Field label="Listing gain" value={selected.listingReturns} />}
                </div>
                {selected.gmpUpdated && <p className="text-[11px] text-[var(--text-muted)]">GMP updated {selected.gmpUpdated}</p>}
                <p className="text-[11px] text-[var(--text-muted)]">
                  Signal combines GMP % and subscription; GMP is an unofficial grey-market indicator and can change quickly.
                </p>
                <div className="flex gap-2">
                  <button onClick={() => toggleApplied(selected)} className={`${isApplied(selected.id) ? 'btn-ghost' : 'groww-btn-primary'} text-sm flex-1 flex items-center justify-center gap-1.5`}>
                    {isApplied(selected.id) ? <><BookmarkCheck className="w-4 h-4" /> Tracked as applied</> : <><BookmarkPlus className="w-4 h-4" /> Track as applied</>}
                  </button>
                  {selected.url && (
                    <a href={selected.url} target="_blank" rel="noopener noreferrer" className="btn-ghost text-sm flex items-center gap-1">
                      Details <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
                <p className="text-[10px] text-[var(--text-muted)]">Applications are made through your broker or bank (UPI/ASBA). VITTIYA only keeps your own tracking list, saved under your sync code (see My History).</p>
              </div>
            )}

            <IpoHeadlines data={news.data} count={6} />
          </div>
        </div>
      )}
    </div>
  );
};
