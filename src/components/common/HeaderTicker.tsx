import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CheckCheck, Clock, Command, ExternalLink, Moon, Search, Sun, X } from 'lucide-react';
import { api, type NewsArticle, type TickerStripItem } from '../../services/api';
import { useApi } from '../../hooks/useApi';
import { usePersistentState } from '../../hooks/usePersistentState';
import { formatNumber, timeAgo } from '../../lib/format';
import { GlobalSearchModal, type SearchableAsset } from './GlobalSearchModal';
import { VittiyaLogo } from './VittiyaLogo';

interface HeaderTickerProps {
  onSelectAsset: (asset: SearchableAsset) => void;
  onLogoClick?: () => void;
  onNavigateTab?: (tabKey: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  alerts: NewsArticle[];
}

function formatStrip(item: TickerStripItem): string {
  switch (item.fmt) {
    case 'usd_bbl':
      return `$${formatNumber(item.price, 2, 'en-US')}`;
    case 'usd_oz':
      return `$${formatNumber(item.price, 1, 'en-US')}`;
    case 'inr_fx':
      return `₹${formatNumber(item.price, 3)}`;
    case 'index':
      return formatNumber(item.price, 2, 'en-US');
    default:
      return formatNumber(item.price, 2);
  }
}

function istSessionLabel(open: boolean): string {
  if (open) return 'NSE OPEN';
  const now = new Date();
  const ist = new Date(now.getTime() + (now.getTimezoneOffset() + 330) * 60000);
  const day = ist.getDay();
  const mins = ist.getHours() * 60 + ist.getMinutes();
  if (day >= 1 && day <= 5 && mins < 555) return 'NSE opens 09:15 IST';
  return 'NSE CLOSED';
}

export const HeaderTicker: React.FC<HeaderTickerProps> = ({
  onSelectAsset,
  onLogoClick,
  onNavigateTab,
  theme,
  onToggleTheme,
  alerts
}) => {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [readIds, setReadIds] = usePersistentState<string[]>('vittiya_read_alerts', []);
  const notifRef = useRef<HTMLDivElement>(null);

  // Real quotes only: polled every 20s while the tab is visible. No synthetic ticks.
  const strip = useApi(() => api.tickerStrip(), [], 20000);
  const prev = useRef<Record<string, number>>({});
  const [flash, setFlash] = useState<Record<string, 'up' | 'down'>>({});

  useEffect(() => {
    const items = strip.data?.items;
    if (!items) return;
    const next: Record<string, 'up' | 'down'> = {};
    for (const it of items) {
      const before = prev.current[it.key];
      if (before !== undefined && before !== it.price) next[it.key] = it.price > before ? 'up' : 'down';
      prev.current[it.key] = it.price;
    }
    setFlash(next);
  }, [strip.data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setShowAlerts(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const alertList = useMemo(() => alerts.filter((a) => a.impactSeverity === 'HIGH').slice(0, 15), [alerts]);
  const unread = alertList.filter((a) => !readIds.includes(a.id)).length;
  const nseOpen = !!strip.data?.venues?.NSE;
  const usOpen = !!strip.data?.venues?.NYSE;

  return (
    <header className="bg-[var(--bg-header)] border-b border-[var(--border-color)] relative z-40 backdrop-blur-xl">
      {/* Live ticker strip */}
      <div className="flex items-center overflow-x-auto py-1.5 px-4 sm:px-6 gap-3 text-xs border-b border-[var(--border-color)] scrollbar-none">
        <span
          className="chip shrink-0"
          style={nseOpen ? { color: 'var(--up)' } : { color: 'var(--warn)' }}
          title="Indian market session (IST)"
        >
          {nseOpen ? <span className="w-1.5 h-1.5 rounded-full bg-[var(--up)] pulse-glow" /> : <Clock className="w-3 h-3" />}
          {istSessionLabel(nseOpen)}
        </span>
        <span className="chip shrink-0" style={usOpen ? { color: 'var(--up)' } : undefined} title="US market session">
          <span className={`w-1.5 h-1.5 rounded-full ${usOpen ? 'bg-[var(--up)] pulse-glow' : 'bg-[var(--text-muted)]'}`} />
          US {usOpen ? 'OPEN' : 'CLOSED'}
        </span>

        {strip.loading && !strip.data &&
          Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton h-5 w-32 shrink-0" />)}
        {strip.error && !strip.data && (
          <span className="text-[var(--text-secondary)] shrink-0">Live quotes unavailable · retrying…</span>
        )}

        {strip.data?.items.map((t) => (
          <button
            key={`${t.key}-${t.price}`}
            onClick={() => onSelectAsset({ symbol: t.key, name: t.label, category: 'INDICES' })}
            className={`flex items-center gap-2 shrink-0 px-2 py-0.5 rounded-lg hover:bg-[var(--card-hover)] transition-colors ${
              flash[t.key] === 'up' ? 'flash-up' : flash[t.key] === 'down' ? 'flash-down' : ''
            }`}
            title={`${t.label} · ${t.market_state === 'OPEN' ? 'trading now' : 'last close'}${t.stale ? ' · cached' : ''}`}
          >
            <span className="text-[var(--text-secondary)] font-medium text-[11px]">{t.label}</span>
            <span className="font-mono font-semibold text-[var(--text-primary)] text-[12px] tabular-nums">{formatStrip(t)}</span>
            <span className={`font-semibold text-[11px] tabular-nums ${t.is_positive ? 'text-up' : 'text-down'}`}>
              {t.change_pct_str}
            </span>
          </button>
        ))}
      </div>

      {/* Navbar */}
      <div className="max-w-[1800px] mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 sm:gap-6">
        <VittiyaLogo size={34} showText onClick={onLogoClick} />

        <button
          onClick={() => setIsSearchOpen(true)}
          className="relative flex-1 min-w-0 max-w-xl group text-left"
          aria-label="Search stocks, indices and commodities"
        >
          <div className="w-full bg-[var(--card-bg)] border border-[var(--border-color)] rounded-full pl-10 pr-3 sm:pr-16 py-2 text-xs group-hover:border-[var(--brand)] transition-colors flex items-center">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-secondary)]" />
            <span className="text-[var(--text-secondary)] truncate"><span className="sm:hidden">Search stocks, indices…</span><span className="hidden sm:inline">Search any NSE / BSE / US stock, index, commodity…</span></span>
            <span className="hidden sm:flex absolute right-2.5 items-center gap-1 font-mono text-[10px] bg-[var(--card-inner)] px-2 py-0.5 rounded-full border border-[var(--border-color)] text-[var(--text-secondary)]">
              <Command className="w-3 h-3" />K
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <button
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="p-2.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-color)] hover:border-[var(--brand)] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
          </button>

          <div className="relative" ref={notifRef}>
            <button
              onClick={() => setShowAlerts((s) => !s)}
              aria-label={`Market alerts${unread ? `, ${unread} unread` : ''}`}
              className="p-2.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--brand)] transition-colors relative"
            >
              <Bell className="w-4 h-4" />
              {unread > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand)] text-[#04110D] font-bold text-[10px] flex items-center justify-center">
                  {unread}
                </span>
              )}
            </button>

            {showAlerts && (
              <div className="absolute right-0 mt-3 w-[min(92vw,440px)] groww-card p-4 z-50 fade-up">
                <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3 mb-3">
                  <div>
                    <h3 className="font-bold text-sm">High-impact alerts</h3>
                    <p className="text-[11px] text-[var(--text-secondary)]">From the live news analyser, refreshed every few minutes</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {unread > 0 && (
                      <button
                        onClick={() => setReadIds(Array.from(new Set([...readIds, ...alertList.map((a) => a.id)])).slice(-300))}
                        className="btn-ghost text-[11px] px-2 py-1 flex items-center gap-1"
                      >
                        <CheckCheck className="w-3.5 h-3.5" /> Mark read
                      </button>
                    )}
                    <button onClick={() => setShowAlerts(false)} aria-label="Close alerts" className="btn-ghost px-2 py-1">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
                  {alertList.length === 0 && (
                    <p className="text-xs text-[var(--text-secondary)] text-center py-8">No high-impact headlines right now.</p>
                  )}
                  {alertList.map((a) => {
                    const isRead = readIds.includes(a.id);
                    return (
                      <div
                        key={a.id}
                        className={`p-3 rounded-xl border transition-colors ${
                          isRead ? 'border-[var(--border-color)] opacity-70' : 'border-[color-mix(in_srgb,var(--brand)_35%,transparent)] bg-[var(--brand-soft)]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)] mb-1">
                          <span className="font-semibold">{a.source} · {a.category}</span>
                          <span>{timeAgo(a.published)}</span>
                        </div>
                        <p className="text-xs font-semibold leading-snug">{a.title}</p>
                        {a.firstOrder && <p className="text-[11px] text-[var(--text-secondary)] mt-1">→ {a.firstOrder}</p>}
                        <div className="flex items-center gap-2 mt-2">
                          <span className={`chip ${a.sentimentScore >= 0 ? 'text-up' : 'text-down'}`}>
                            {a.sentimentLabel} {a.sentimentScore > 0 ? '+' : ''}{a.sentimentScore}
                          </span>
                          <a
                            href={a.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setReadIds([...readIds, a.id].slice(-300))}
                            className="text-[11px] text-brand flex items-center gap-1 hover:underline"
                          >
                            Read <ExternalLink className="w-3 h-3" />
                          </a>
                          <button
                            onClick={() => {
                              setReadIds([...readIds, a.id].slice(-300));
                              onNavigateTab?.('news');
                              setShowAlerts(false);
                            }}
                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-auto"
                          >
                            Open in News →
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <GlobalSearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} onSelectAsset={onSelectAsset} />
    </header>
  );
};
