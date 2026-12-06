const SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', HKD: 'HK$' };

export function currencySymbol(currency?: string | null): string {
  return SYMBOLS[(currency || 'INR').toUpperCase()] ?? `${currency} `;
}

export function formatPrice(value: number | null | undefined, currency?: string | null, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const ccy = (currency || 'INR').toUpperCase();
  const locale = ccy === 'INR' ? 'en-IN' : 'en-US';
  return `${currencySymbol(ccy)}${value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatNumber(value: number | null | undefined, digits = 2, locale = 'en-IN'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function compactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e7) return `${(value / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${(value / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

export function pct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

export function timeAgo(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return '';
  const diff = Math.max(0, Date.now() / 1000 - epochSeconds);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function clockTime(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const toneClass = (positive: boolean | undefined) => (positive ? 'text-up' : 'text-down');
