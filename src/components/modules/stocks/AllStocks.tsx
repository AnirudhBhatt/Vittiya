import React, { useEffect, useState } from 'react';
import { Database, Search } from 'lucide-react';
import { api } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { compactNumber, formatNumber, formatPrice } from '../../../lib/format';
import { Change, ErrorState, SectionHeader, Segmented, SkeletonRows } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
}

const MARKETS = ['india', 'us'] as const;
type Market = (typeof MARKETS)[number];
const SORTS: Record<Market, string[]> = {
  india: ['turnover', 'change', 'volume', 'price', 'listed', 'symbol'],
  us: ['symbol', 'name']
};
const SORT_LABELS: Record<string, string> = {
  turnover: 'Turnover', change: 'Change', volume: 'Volume', price: 'Price', listed: 'Newest', symbol: 'A–Z', name: 'Company name'
};

export const AllStocks: React.FC<Props> = ({ onSelectStock }) => {
  const [market, setMarket] = useState<Market>('india');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [exchange, setExchange] = useState('all');
  const [industry, setIndustry] = useState('');
  const [sort, setSort] = useState('turnover');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => { setQuery(q); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const switchMarket = (m: Market) => {
    setMarket(m);
    setExchange('all');
    setIndustry('');
    setSort(SORTS[m][0]);
    setOrder(m === 'us' ? 'asc' : 'desc');
    setPage(1);
  };

  const list = useApi(
    () => api.universe({ q: query, market, exchange, industry, sort, order, page, size: 50 }),
    [query, market, exchange, industry, sort, order, page]
  );
  const symbols = (list.data?.items ?? []).map((i) => i.quote_symbol);
  const live = useApi(() => (symbols.length ? api.quotes(symbols) : Promise.resolve(null)), [symbols.join(',')], 60000);
  const m = list.data?.market;
  const unit = list.data?.turnover_unit ?? '';
  const exchanges = list.data?.exchanges ?? ['all'];

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Database className="w-5 h-5" />}
          title="All Stocks"
          subtitle={
            market === 'india'
              ? `Every stock on NSE and BSE (Mainboard and SME), with the latest session's prices from the exchange bhavcopies${list.data?.session_date ? ` (${list.data.session_date})` : ''} and live quotes for the rows on screen`
              : 'Every stock listed on NASDAQ, NYSE, NYSE American and Cboe, with live quotes for the rows on screen'
          }
          right={<Segmented options={MARKETS} value={market} onChange={switchMarket} labels={{ india: 'India', us: 'United States' }} />}
        />
        {m && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
            <div className="card-inner p-3"><div className="text-[10px] uppercase text-[var(--text-muted)]">Listed</div><div className="font-mono font-bold">{formatNumber(m.listed, 0)}</div></div>
            {Object.entries(m.by_exchange).slice(0, 2).map(([ex, n]) => (
              <div key={ex} className="card-inner p-3"><div className="text-[10px] uppercase text-[var(--text-muted)]">On {ex}</div><div className="font-mono font-bold">{formatNumber(n, 0)}</div></div>
            ))}
            {market === 'india' ? (
              <>
                <div className="card-inner p-3"><div className="text-[10px] uppercase text-[var(--text-muted)]">Advancing / declining</div><div className="font-mono font-bold"><span className="text-up">{formatNumber(m.advancing, 0)}</span> / <span className="text-down">{formatNumber(m.declining, 0)}</span></div></div>
                <div className="card-inner p-3"><div className="text-[10px] uppercase text-[var(--text-muted)]">Top gainer</div><div className="font-mono font-bold truncate">{m.top_gainers[0] ? `${m.top_gainers[0].symbol} +${m.top_gainers[0].change_pct}%` : '—'}</div></div>
              </>
            ) : (
              Object.entries(m.by_exchange).slice(2, 5).map(([ex, n]) => (
                <div key={ex} className="card-inner p-3"><div className="text-[10px] uppercase text-[var(--text-muted)]">On {ex}</div><div className="font-mono font-bold">{formatNumber(n, 0)}</div></div>
              ))
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input className="input w-full pl-9" placeholder={market === 'india' ? 'Search by symbol, company or ISIN' : 'Search by ticker or company'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stocks" />
          </label>
          <select className="input w-auto max-w-[220px]" value={exchange} onChange={(e) => { setExchange(e.target.value); setPage(1); }} aria-label="Exchange">
            {exchanges.map((x) => <option key={x} value={x}>{x === 'all' ? 'All exchanges' : x === 'SME' ? 'SME only' : x}</option>)}
          </select>
          {market === 'india' && (
            <select className="input w-auto max-w-[220px]" value={industry} onChange={(e) => { setIndustry(e.target.value); setPage(1); }} aria-label="Industry">
              <option value="">All industries</option>
              {(list.data?.industries ?? []).map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
            </select>
          )}
          <select className="input w-auto max-w-[220px]" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label="Sort by">
            {SORTS[market].map((s) => <option key={s} value={s}>Sort: {SORT_LABELS[s]}</option>)}
          </select>
          <button className="btn-ghost text-xs" onClick={() => setOrder(order === 'desc' ? 'asc' : 'desc')}>{order === 'desc' ? '↓ Descending' : '↑ Ascending'}</button>
        </div>
      </div>

      <div className="groww-card p-3 sm:p-5">
        {list.error && !list.data && <ErrorState message={`Stock list unavailable: ${list.error}`} onRetry={list.reload} />}
        {!list.data && !list.error && <SkeletonRows rows={8} className="h-10" />}
        {list.data && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left px-2 py-2">Company</th>
                    <th className="text-left px-2 py-2 hidden md:table-cell">{market === 'india' ? 'Industry' : 'Exchange'}</th>
                    <th className="text-right px-2 py-2">Price</th>
                    <th className="text-right px-2 py-2">Change</th>
                    {market === 'india' && <th className="text-right px-2 py-2 hidden sm:table-cell">Volume</th>}
                    {market === 'india' && <th className="text-right px-2 py-2 hidden lg:table-cell">Turnover ({unit})</th>}
                    {market === 'india' && <th className="text-right px-2 py-2 hidden lg:table-cell">Listed</th>}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((s) => {
                    const lq = live.data?.quotes[s.quote_symbol];
                    const price = lq?.price ?? s.last?.close;
                    const chg = lq?.change_pct ?? s.last?.change_pct;
                    return (
                      <tr key={`${s.market}-${s.symbol}`} onClick={() => onSelectStock(s.quote_symbol)} className="border-t border-[var(--border-color)] hover:bg-[var(--brand-soft)] cursor-pointer">
                        <td className="px-2 py-2.5">
                          <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                            {s.symbol}
                            {s.board === 'SME' && <span className="chip text-[9px]">SME</span>}
                            {market === 'india' && <span className="text-[9px] text-[var(--text-muted)] font-normal">{s.exchange}</span>}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] truncate max-w-[240px]">{s.name}</div>
                        </td>
                        <td className="px-2 py-2.5 text-xs text-[var(--text-secondary)] hidden md:table-cell">{market === 'india' ? s.industry ?? '—' : s.exchange}</td>
                        <td className="px-2 py-2.5 text-right font-mono">{price != null ? formatPrice(price, s.currency) : live.loading ? '…' : '—'}</td>
                        <td className="px-2 py-2.5 text-right"><Change value={chg ?? null} text={chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '—'} icon={false} className="text-xs" /></td>
                        {market === 'india' && <td className="px-2 py-2.5 text-right font-mono text-xs hidden sm:table-cell">{s.last ? compactNumber(s.last.volume) : '—'}</td>}
                        {market === 'india' && <td className="px-2 py-2.5 text-right font-mono text-xs hidden lg:table-cell">{s.last ? formatNumber(s.last.turnover) : '—'}</td>}
                        {market === 'india' && <td className="px-2 py-2.5 text-right text-xs text-[var(--text-secondary)] hidden lg:table-cell">{s.listed_on ?? '—'}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between pt-3 text-xs text-[var(--text-secondary)]">
              <span>{formatNumber(list.data.total, 0)} stocks · page {list.data.page} of {formatNumber(list.data.pages, 0)}</span>
              <span className="flex gap-2">
                <button className="btn-ghost px-3 py-1 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <button className="btn-ghost px-3 py-1 disabled:opacity-40" disabled={page >= list.data.pages} onClick={() => setPage(page + 1)}>Next</button>
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] pt-2">Source: {list.data.source}. Prices on screen update live during market hours.</p>
          </>
        )}
      </div>
    </div>
  );
};
