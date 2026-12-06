import React, { useEffect, useState } from 'react';
import { BookmarkCheck, Bot, CandlestickChart, Check, Copy, History, Network, PiggyBank, ShieldAlert, Star, Trash2, Wallet } from 'lucide-react';
import { api } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { getSyncCode, isValidSyncCode, onSyncStatus, switchSyncCode, type SyncStatus } from '../../../lib/sync';
import { timeAgo } from '../../../lib/format';
import { EmptyState, ErrorState, SectionHeader, Segmented, SkeletonRows } from '../../ui';

interface Props {
  onNavigateTab: (tab: string) => void;
  onSelectStock: (symbol: string) => void;
}

const KINDS = {
  simulation: { label: 'Scenarios', icon: Network, tab: 'causal' },
  stress_test: { label: 'Stress tests', icon: ShieldAlert, tab: 'portfolio' },
  question: { label: 'Questions', icon: Bot, tab: 'chat' },
  ipo_tracked: { label: 'IPOs', icon: BookmarkCheck, tab: 'ipos' },
  watchlist: { label: 'Watchlist', icon: Star, tab: 'dashboard' },
  sip_plan: { label: 'SIP plans', icon: PiggyBank, tab: 'dashboard' },
  holding: { label: 'Holdings', icon: Wallet, tab: 'portfolio' },
  paper_trade: { label: 'Paper trades', icon: CandlestickChart, tab: 'paper' }
} as const;
type Kind = keyof typeof KINDS;
const FILTERS = ['All', 'Scenarios', 'Stress tests', 'Questions', 'IPOs', 'Watchlist', 'SIP plans', 'Holdings', 'Paper trades'] as const;

export const MyHistory: React.FC<Props> = ({ onNavigateTab, onSelectStock }) => {
  const [code] = useState(getSyncCode);
  const history = useApi(() => api.history(code, 200), [code], 60000);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [status, setStatus] = useState<SyncStatus>({ state: 'idle' });
  const [copied, setCopied] = useState(false);
  const [other, setOther] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  useEffect(() => onSyncStatus(setStatus), []);

  const items = (history.data?.items ?? []).filter(
    (i) => filter === 'All' || KINDS[i.kind as Kind]?.label === filter
  );

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const restore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidSyncCode(other)) return setRestoreMsg('That code does not look right. It has four groups of four characters.');
    try {
      await switchSyncCode(other);
      window.location.reload();
    } catch {
      setRestoreMsg('No saved data was found for that code.');
    }
  };

  const clear = async () => {
    if (!window.confirm('Delete your whole activity history? This cannot be undone.')) return;
    await api.clearHistory(code);
    history.reload();
  };

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6">
        <SectionHeader
          icon={<History className="w-5 h-5" />}
          title="My History"
          subtitle="Your own activity: scenarios you ran, stress tests, questions, tracked IPOs, watchlist, holdings and SIP plans. Market data is never stored here; it is always fetched live."
        />
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        <div className="groww-card p-5 space-y-4 lg:order-2 self-start">
          <h3 className="font-bold text-sm">Sync code</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Your data is saved under this private code. Enter it on another device to bring your watchlist, holdings, plans and history with you.
          </p>
          <div className="flex items-center gap-2">
            <code className="card-inner px-3 py-2 font-mono text-sm flex-1 text-center select-all">{code}</code>
            <button onClick={copy} className="btn-ghost p-2" aria-label="Copy sync code">
              {copied ? <Check className="w-4 h-4 text-up" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {status.state === 'saving' && 'Saving…'}
            {status.state === 'saved' && `Saved ${status.at ? timeAgo(status.at) : ''}`}
            {status.state === 'offline' && 'Could not reach the server; changes stay in this browser and sync later.'}
            {status.state === 'idle' && 'Changes save automatically.'}
          </div>
          <form onSubmit={restore} className="space-y-2 pt-3 border-t border-[var(--border-color)]">
            <label className="text-[11px] font-semibold text-[var(--text-secondary)]" htmlFor="sync-code">Use a code from another device</label>
            <div className="flex gap-2">
              <input id="sync-code" className="input flex-1 font-mono" placeholder="xxxx-xxxx-xxxx-xxxx" value={other} onChange={(e) => setOther(e.target.value)} />
              <button type="submit" className="groww-btn-primary px-3 text-sm">Load</button>
            </div>
            {restoreMsg && <p className="text-[11px] text-down">{restoreMsg}</p>}
          </form>
        </div>

        <div className="lg:col-span-2 lg:order-1 groww-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented options={FILTERS} value={filter} onChange={setFilter} />
            {(history.data?.items.length ?? 0) > 0 && (
              <button onClick={clear} className="btn-ghost text-xs flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Clear</button>
            )}
          </div>
          {history.error && !history.data && <ErrorState message={`History unavailable: ${history.error}`} onRetry={history.reload} />}
          {!history.data && !history.error && <SkeletonRows rows={5} className="h-12" />}
          {history.data && items.length === 0 && (
            <EmptyState title="Nothing here yet" hint="Run a scenario, ask the assistant, track an IPO or add to your watchlist, and it will appear here." />
          )}
          <ol className="space-y-2">
            {items.map((i, idx) => {
              const meta = KINDS[i.kind as Kind];
              const Icon = meta?.icon ?? History;
              const symbol = typeof i.detail?.symbol === 'string' ? i.detail.symbol : null;
              return (
                <li key={`${i.at}-${idx}`} className="card-inner p-3 flex items-start gap-3">
                  <Icon className="w-4 h-4 text-brand mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium leading-snug break-words">{i.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {meta?.label ?? i.kind} · {new Date(i.at * 1000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </div>
                  </div>
                  <button
                    onClick={() => (symbol ? onSelectStock(symbol) : onNavigateTab(meta?.tab ?? 'masterDashboard'))}
                    className="btn-ghost text-[11px] px-2 py-1 shrink-0"
                  >
                    Open
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
};
