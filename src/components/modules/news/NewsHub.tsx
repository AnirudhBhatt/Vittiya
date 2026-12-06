import React, { useMemo, useState } from 'react';
import { Loader2, Newspaper, Search, X } from 'lucide-react';
import { api, type NewsArticle, type NewsFeed } from '../../../services/api';
import { clockTime } from '../../../lib/format';
import { EmptyState, ErrorState, SectionHeader, SkeletonRows } from '../../ui';
import { NewsCard } from './NewsCard';

interface NewsHubProps {
  feed: NewsFeed | null;
  error: string | null;
  updatedAt: number | null;
  onReload: () => void;
  onSelectStock: (symbol: string) => void;
  onSimulate: (headline: string) => void;
}

const CATEGORIES = [
  'ALL', 'Geopolitics', 'Policy', 'Global Issues', 'Energy', 'Banking', 'Supply Chain',
  'IT & Tech', 'Agriculture', 'IPO', 'Scams & Governance', 'Markets'
];
const SCOPES = ['ALL', 'Local (India)', 'Glocal', 'Global'] as const;

export const NewsHub: React.FC<NewsHubProps> = ({ feed, error, updatedAt, onReload, onSelectStock, onSimulate }) => {
  const [category, setCategory] = useState('ALL');
  const [scope, setScope] = useState<(typeof SCOPES)[number]>('ALL');
  const [impactOnly, setImpactOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NewsArticle[] | null>(null);
  const [searching, setSearching] = useState(false);

  const items = useMemo(() => {
    const base = searchResults ?? feed?.items ?? [];
    return base.filter(
      (n) =>
        (category === 'ALL' || n.category === category) &&
        (scope === 'ALL' || n.scope === scope) &&
        (!impactOnly || n.firstOrder)
    );
  }, [feed, searchResults, category, scope, impactOnly]);

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setSearching(true);
    try {
      setSearchResults((await api.newsSearch(q, 30)).items);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const mood = feed?.market_mood ?? 0;

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-5">
        <SectionHeader
          icon={<Newspaper className="w-5 h-5" />}
          title="Sector News Radar"
          subtitle={
            <>
              Live from Economic Times, Moneycontrol, Mint, NDTV Profit and Google News · de-duplicated, sentiment-scored and
              traced through the causal graph{updatedAt ? ` · updated ${clockTime(updatedAt)}` : ''}
            </>
          }
          right={
            feed && (
              <div className="flex items-center gap-2">
                <span className="chip">{feed.total} stories</span>
                <span className={`chip ${mood > 3 ? 'text-up' : mood < -3 ? 'text-down' : ''}`}>
                  Mood {mood > 0 ? '+' : ''}{mood}
                </span>
              </div>
            )
          }
        />

        <form onSubmit={runSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              className="input pl-9"
              placeholder="Search news for a company, sector or theme (e.g. 'Adani', 'semiconductor', 'monsoon')"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button className="groww-btn-primary text-sm flex items-center gap-1.5" disabled={searching}>
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Search
          </button>
          {searchResults && (
            <button
              type="button"
              className="btn-ghost text-xs flex items-center gap-1"
              onClick={() => {
                setSearchResults(null);
                setQuery('');
              }}
            >
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </form>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
          <div className="flex gap-1.5 overflow-x-auto scrollbar-none pb-1">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`groww-pill-tab text-xs ${category === c ? 'groww-pill-tab-active' : 'groww-pill-tab-inactive'}`}
              >
                {c === 'ALL' ? 'All' : c}
                {c !== 'ALL' && feed?.categories[c] ? <span className="ml-1 opacity-60">{feed.categories[c]}</span> : null}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="seg" role="group">
              {SCOPES.map((s) => (
                <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}>
                  {s === 'ALL' ? 'All' : s === 'Glocal' ? 'India+Global' : s === 'Local (India)' ? 'India' : 'Global'}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={impactOnly} onChange={(e) => setImpactOnly(e.target.checked)} className="accent-[var(--brand)]" />
              With ripple effects
            </label>
          </div>
        </div>
      </div>

      {error && !feed && <ErrorState message={`Live news unavailable: ${error}`} onRetry={onReload} />}
      {!feed && !error && <SkeletonRows rows={6} className="h-32" />}

      {searchResults && <p className="text-xs text-[var(--text-secondary)]">{searchResults.length} results for “{query}”</p>}

      {(feed || searchResults) && items.length === 0 && (
        <EmptyState title="No stories match these filters" hint="Try another category or clear the search." />
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {items.map((n) => (
          <NewsCard key={n.id} item={n} onSelectStock={onSelectStock} onSimulate={onSimulate} />
        ))}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        Sentiment uses a finance word lexicon; ripple effects come from VITTIYA's causal graph. Headlines link to the original publishers.
      </p>
    </div>
  );
};
