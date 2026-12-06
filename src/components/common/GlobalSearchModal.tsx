import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Loader2, Search, X } from 'lucide-react';
import { api, type Quote, type SearchResult } from '../../services/api';
import { usePersistentState } from '../../hooks/usePersistentState';
import { formatNumber } from '../../lib/format';

export interface SearchableAsset {
  symbol: string;
  name: string;
  category: 'STOCKS' | 'INDICES' | 'COMMODITIES' | 'FOREX' | 'IPOS';
  exchange?: string;
}

const QUICK: SearchableAsset[] = [
  { symbol: 'NIFTY', name: 'Nifty 50 Index', category: 'INDICES', exchange: 'NSE' },
  { symbol: 'SENSEX', name: 'BSE Sensex', category: 'INDICES', exchange: 'BSE' },
  { symbol: 'BANKNIFTY', name: 'Nifty Bank', category: 'INDICES', exchange: 'NSE' },
  { symbol: 'RELIANCE', name: 'Reliance Industries', category: 'STOCKS', exchange: 'NSE' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank', category: 'STOCKS', exchange: 'NSE' },
  { symbol: 'TCS', name: 'Tata Consultancy Services', category: 'STOCKS', exchange: 'NSE' },
  { symbol: 'TATASTEEL', name: 'Tata Steel', category: 'STOCKS', exchange: 'NSE' },
  { symbol: 'INFY', name: 'Infosys', category: 'STOCKS', exchange: 'NSE' },
  { symbol: 'BRENT', name: 'Brent Crude Oil Futures', category: 'COMMODITIES', exchange: 'ICE' },
  { symbol: 'GOLD', name: 'Gold Futures', category: 'COMMODITIES', exchange: 'COMEX' },
  { symbol: 'USDINR', name: 'US Dollar / Indian Rupee', category: 'FOREX', exchange: 'FX' },
  { symbol: 'AAPL', name: 'Apple Inc.', category: 'STOCKS', exchange: 'NASDAQ' }
];

function categoryOf(r: SearchResult): SearchableAsset['category'] {
  const t = (r.type || '').toUpperCase();
  if (t.includes('INDEX')) return 'INDICES';
  if (t.includes('FUTURE')) return 'COMMODITIES';
  if (t.includes('CURRENCY')) return 'FOREX';
  return 'STOCKS';
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSelectAsset: (asset: SearchableAsset) => void;
}

export const GlobalSearchModal: React.FC<Props> = ({ isOpen, onClose, onSelectAsset }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchableAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [recent, setRecent] = usePersistentState<SearchableAsset[]>('vittiya_recent_search', []);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActive(0);
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [isOpen]);

  // Debounced live search against the backend
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await api.search(q);
        setResults(
          res.results.slice(0, 10).map((r) => ({
            symbol: r.symbol,
            name: r.name,
            category: categoryOf(r),
            exchange: r.exchange
          }))
        );
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
        setActive(0);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const list = useMemo(() => {
    if (query.trim()) {
      const direct: SearchableAsset = {
        symbol: query.trim().toUpperCase().replace(/\s+/g, ''),
        name: 'Open this symbol directly',
        category: 'STOCKS',
        exchange: 'NSE'
      };
      const hasDirect = results.some((r) => r.symbol === direct.symbol);
      return hasDirect || results.length ? results : [direct];
    }
    const seen = new Set<string>();
    return [...recent, ...QUICK].filter((a) => (seen.has(a.symbol) ? false : (seen.add(a.symbol), true))).slice(0, 12);
  }, [query, results, recent]);

  // Live prices for whatever is listed
  useEffect(() => {
    if (!isOpen || list.length === 0) return;
    const syms = list.map((a) => a.symbol).slice(0, 12);
    let cancelled = false;
    api
      .quotes(syms)
      .then((r) => !cancelled && setQuotes((prev) => ({ ...prev, ...r.quotes })))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isOpen, list]);

  const choose = (a: SearchableAsset) => {
    setRecent([a, ...recent.filter((r) => r.symbol !== a.symbol)].slice(0, 6));
    onSelectAsset(a);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[10vh] px-4" role="dialog" aria-modal="true" aria-label="Search">
      <button aria-label="Close search" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl groww-card overflow-hidden fade-up">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-color)]">
          <Search className="w-4 h-4 text-[var(--text-secondary)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, list.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              }
              if (e.key === 'Enter' && list[active]) choose(list[active]);
            }}
            placeholder="Company name or symbol, e.g. 'navin fluorine', 'INFY', 'NVDA'"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--text-muted)]"
          />
          {loading && <Loader2 className="w-4 h-4 animate-spin text-[var(--brand)]" />}
          <button onClick={onClose} aria-label="Close" className="btn-ghost px-2 py-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {!query.trim() && (
            <div className="px-3 pt-1 pb-2 text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
              {recent.length ? 'Recent & popular' : 'Popular'}
            </div>
          )}
          {list.map((a, i) => {
            const q = quotes[a.symbol];
            return (
              <button
                key={`${a.symbol}-${i}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(a)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                  i === active ? 'bg-[var(--card-hover)]' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[var(--card-inner)] border border-[var(--border-color)] flex items-center justify-center text-[10px] font-bold text-brand shrink-0">
                    {a.symbol.replace(/[^A-Z0-9]/g, '').slice(0, 3)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{a.symbol}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      {a.name} {a.exchange ? `· ${a.exchange}` : ''}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {q ? (
                    <>
                      <div className="text-sm font-mono font-semibold tabular-nums">{formatNumber(q.price)}</div>
                      <div className={`text-[11px] font-semibold ${q.is_positive ? 'text-up' : 'text-down'}`}>{q.change_pct_str}</div>
                    </>
                  ) : (
                    <span className="chip">{a.category}</span>
                  )}
                </div>
              </button>
            );
          })}
          {query.trim() && !loading && results.length === 0 && (
            <p className="px-3 py-2 text-[11px] text-[var(--text-secondary)]">No match from search; press Enter to open it as an NSE symbol.</p>
          )}
        </div>
        <div className="px-4 py-2 border-t border-[var(--border-color)] text-[10px] text-[var(--text-muted)] flex items-center gap-3">
          <span className="flex items-center gap-1"><CornerDownLeft className="w-3 h-3" /> open</span>
          <span>↑ ↓ navigate</span>
          <span>Esc close</span>
        </div>
      </div>
    </div>
  );
};
