import React from 'react';
import { AlertTriangle, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { clockTime } from '../../lib/format';

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`skeleton ${className}`} aria-hidden="true" />
);

export const SkeletonRows: React.FC<{ rows?: number; className?: string }> = ({ rows = 4, className = 'h-12' }) => (
  <div className="space-y-2">
    {Array.from({ length: rows }).map((_, i) => (
      <Skeleton key={i} className={`${className} w-full`} />
    ))}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void; compact?: boolean }> = ({
  message,
  onRetry,
  compact
}) => (
  <div
    role="alert"
    className={`card-inner flex items-center justify-between gap-3 ${compact ? 'p-3' : 'p-5'} text-xs text-[var(--text-secondary)]`}
  >
    <div className="flex items-center gap-2">
      <AlertTriangle className="w-4 h-4 text-[var(--warn)] shrink-0" />
      <span>{message}</span>
    </div>
    {onRetry && (
      <button onClick={onRetry} className="btn-ghost text-xs flex items-center gap-1.5">
        <RefreshCw className="w-3.5 h-3.5" /> Retry
      </button>
    )}
  </div>
);

export const EmptyState: React.FC<{ title: string; hint?: string; icon?: React.ReactNode }> = ({ title, hint, icon }) => (
  <div className="text-center py-10 space-y-2">
    {icon && <div className="flex justify-center text-[var(--text-muted)]">{icon}</div>}
    <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
    {hint && <p className="text-xs text-[var(--text-secondary)]">{hint}</p>}
  </div>
);

export const LiveBadge: React.FC<{ state?: 'OPEN' | 'CLOSED'; stale?: boolean; updatedAt?: number | null }> = ({
  state,
  stale,
  updatedAt
}) => {
  if (stale) {
    return (
      <span className="chip" style={{ color: 'var(--warn)', borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)' }}>
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--warn)]" /> CACHED
      </span>
    );
  }
  const open = state === 'OPEN';
  return (
    <span
      className="chip"
      title={updatedAt ? `Updated ${clockTime(updatedAt)}` : undefined}
      style={open ? { color: 'var(--up)', borderColor: 'color-mix(in srgb, var(--up) 40%, transparent)' } : undefined}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${open ? 'bg-[var(--up)] pulse-glow' : 'bg-[var(--text-muted)]'}`} />
      {open ? 'LIVE' : state === 'CLOSED' ? 'MARKET CLOSED' : 'LIVE DATA'}
      {updatedAt ? <span className="font-normal opacity-70">· {clockTime(updatedAt)}</span> : null}
    </span>
  );
};

export const Change: React.FC<{ value?: number | null; text?: string; className?: string; icon?: boolean }> = ({
  value,
  text,
  className = '',
  icon = true
}) => {
  if (value === null || value === undefined) return <span className={`text-[var(--text-muted)] ${className}`}>—</span>;
  const up = value >= 0;
  return (
    <span className={`inline-flex items-center font-semibold tabular-nums ${up ? 'text-up' : 'text-down'} ${className}`}>
      {icon && (up ? <TrendingUp className="w-3.5 h-3.5 mr-0.5" /> : <TrendingDown className="w-3.5 h-3.5 mr-0.5" />)}
      {text ?? `${up ? '+' : ''}${value.toFixed(2)}%`}
    </span>
  );
};

export const Sparkline: React.FC<{ data: number[]; positive?: boolean; width?: number; height?: number }> = ({
  data,
  positive = true,
  width = 90,
  height = 28
}) => {
  if (!data || data.length < 2) return <div style={{ width, height }} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data
    .map((v, i) => `${(i / (data.length - 1)) * width},${height - ((v - min) / span) * (height - 4) - 2}`)
    .join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={positive ? 'var(--up)' : 'var(--down)'}
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
};

export const SectionHeader: React.FC<{
  icon?: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
}> = ({ icon, title, subtitle, right }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div className="flex items-center gap-3 min-w-0">
      {icon && (
        <div className="w-10 h-10 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center shrink-0">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <h2 className="text-lg font-bold tracking-tight text-[var(--text-primary)] truncate">{title}</h2>
        {subtitle && <div className="text-xs text-[var(--text-secondary)] mt-0.5">{subtitle}</div>}
      </div>
    </div>
    {right && <div className="flex items-center gap-2 flex-wrap">{right}</div>}
  </div>
);

export const Segmented = <T extends string>({
  options,
  value,
  onChange,
  labels
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
}) => (
  <div className="seg overflow-x-auto scrollbar-none max-w-full" role="group">
    {options.map((o) => (
      <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}>
        {labels?.[o] ?? o}
      </button>
    ))}
  </div>
);

export const Modal: React.FC<{ open: boolean; onClose: () => void; title: string; children: React.ReactNode }> = ({
  open,
  onClose,
  title,
  children
}) => {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button aria-label="Close" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative groww-card w-full max-w-lg p-6 fade-up max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold">{title}</h3>
          <button onClick={onClose} className="btn-ghost text-xs px-2.5 py-1">
            Esc
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};
