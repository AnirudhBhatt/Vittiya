import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip } from 'react-leaflet';
import L from 'leaflet';
import { ExternalLink, Globe, LineChart } from 'lucide-react';
import { api } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber, timeAgo } from '../../../lib/format';
import { Change, ErrorState, SectionHeader, Segmented, SkeletonRows } from '../../ui';

interface Props {
  onSelectSymbol: (symbol: string) => void;
}

interface Country {
  code: string;
  name: string;
  index: string;
  lat: number;
  lng: number;
  /** Structural links to Indian markets: what flows between them and which listed sectors feel it. */
  link: string;
  sectors: string[];
  stocks: string[];
}

const COUNTRIES: Country[] = [
  { code: 'IN', name: 'India', index: 'Nifty 50', lat: 21, lng: 78.9, link: 'Home market. Domestic rates, monsoon and government capex drive earnings.', sectors: ['Banks', 'Autos', 'Infra'], stocks: ['HDFCBANK', 'RELIANCE', 'LT'] },
  { code: 'US', name: 'United States', index: 'S&P 500', lat: 38.9, lng: -77, link: 'Largest market for Indian IT and pharma exports; Fed policy and the dollar steer foreign flows into India.', sectors: ['IT Services', 'Pharma'], stocks: ['TCS', 'INFY', 'SUNPHARMA'] },
  { code: 'GB', name: 'United Kingdom', index: 'FTSE 100', lat: 51.5, lng: -0.1, link: 'Key market for Indian IT, autos (JLR) and steel (Tata Steel UK).', sectors: ['Autos', 'Steel', 'IT'], stocks: ['TMPV', 'TATASTEEL', 'TECHM'] },
  { code: 'DE', name: 'Germany', index: 'DAX', lat: 52.5, lng: 13.4, link: 'Europe’s industrial core; demand for Indian auto components, chemicals and engineering.', sectors: ['Auto Ancillary', 'Chemicals'], stocks: ['BHARATFORG', 'SONACOMS'] },
  { code: 'FR', name: 'France', index: 'CAC 40', lat: 48.9, lng: 2.35, link: 'Defence and aerospace partner; luxury demand signals for consumer exporters.', sectors: ['Defence', 'Aerospace'], stocks: ['HAL', 'BEL'] },
  { code: 'JP', name: 'Japan', index: 'Nikkei 225', lat: 35.7, lng: 139.7, link: 'Large FDI source (Suzuki, infra lending); yen moves affect carry trades and auto supply chains.', sectors: ['Autos', 'Infra'], stocks: ['MARUTI', 'LT'] },
  { code: 'CN', name: 'China', index: 'Shanghai Composite', lat: 31.2, lng: 121.5, link: 'India’s biggest source of imports: electronics, APIs, solar modules, steel. Demand there sets metal prices.', sectors: ['Metals', 'Pharma APIs', 'Electronics'], stocks: ['TATASTEEL', 'HINDALCO', 'DIVISLAB'] },
  { code: 'HK', name: 'Hong Kong', index: 'Hang Seng', lat: 22.3, lng: 114.2, link: 'Barometer for China risk appetite and emerging-market fund flows.', sectors: ['EM flows'], stocks: [] },
  { code: 'KR', name: 'South Korea', index: 'KOSPI', lat: 37.6, lng: 127, link: 'Memory chip and electronics cycle; Korean groups are large manufacturers in India.', sectors: ['Electronics', 'Autos'], stocks: ['DIXON'] },
  { code: 'TW', name: 'Taiwan', index: 'TAIEX', lat: 25, lng: 121.6, link: 'Semiconductor supply; chip availability affects Indian autos and electronics makers.', sectors: ['Semiconductors', 'Autos'], stocks: ['DIXON', 'TATAELXSI'] },
  { code: 'SG', name: 'Singapore', index: 'Straits Times', lat: 1.35, lng: 103.8, link: 'Top FDI routing hub into India and a regional fund-flow barometer.', sectors: ['FDI flows'], stocks: [] },
  { code: 'AU', name: 'Australia', index: 'ASX 200', lat: -33.9, lng: 151.2, link: 'Supplier of coking coal and LNG to India; mining cycle bellwether.', sectors: ['Steel', 'Power'], stocks: ['TATASTEEL', 'JSWSTEEL'] },
  { code: 'SA', name: 'Saudi Arabia', index: 'Tadawul', lat: 24.7, lng: 46.7, link: 'Major crude supplier; OPEC+ output decisions move Indian fuel costs and the rupee.', sectors: ['Oil Marketing', 'Aviation', 'Paints'], stocks: ['BPCL', 'INDIGO', 'ASIANPAINT'] },
  { code: 'IL', name: 'Israel', index: 'TA-125', lat: 32.1, lng: 34.8, link: 'Defence and port partner; regional conflict risk feeds into crude prices.', sectors: ['Defence', 'Ports'], stocks: ['ADANIPORTS', 'BEL'] },
  { code: 'ZA', name: 'South Africa', index: 'JSE Top 40', lat: -26.2, lng: 28, link: 'Coal, gold and platinum supplier; Indian autos and pharma sell into Africa via SA.', sectors: ['Coal', 'Pharma'], stocks: ['CIPLA'] },
  { code: 'BR', name: 'Brazil', index: 'Bovespa', lat: -23.5, lng: -46.6, link: 'Soy oil, sugar and iron ore producer; sets global agri and ore prices.', sectors: ['Edible Oils', 'Sugar'], stocks: [] },
  { code: 'CA', name: 'Canada', index: 'TSX', lat: 43.7, lng: -79.4, link: 'Pulses, potash and pension-fund investment into Indian infrastructure.', sectors: ['Fertilisers', 'Infra'], stocks: [] },
  { code: 'MX', name: 'Mexico', index: 'IPC', lat: 19.4, lng: -99.1, link: 'Competing manufacturing hub for US supply chains (auto parts, electronics).', sectors: ['Auto Ancillary'], stocks: [] },
  { code: 'ID', name: 'Indonesia', index: 'Jakarta Composite', lat: -6.2, lng: 106.8, link: 'Palm oil and thermal coal supplier to India.', sectors: ['FMCG', 'Power'], stocks: ['HINDUNILVR', 'NTPC'] }
];

/** Structural trade lanes that matter to Indian markets. */
const TRADE_LANES: { id: string; from: [number, number]; to: [number, number]; label: string }[] = [
  { id: 'crude', from: [26.5, 50.5], to: [19, 72.8], label: 'Crude oil: Gulf → India' },
  { id: 'chips', from: [25, 121.6], to: [12.9, 77.6], label: 'Semiconductors: Taiwan → India' },
  { id: 'coal', from: [-23.5, 151], to: [20.3, 86.6], label: 'Coking coal: Australia → India' },
  { id: 'china', from: [31.2, 121.5], to: [19, 72.8], label: 'Electronics, APIs, solar: China → India' },
  { id: 'it', from: [12.9, 77.6], to: [40.7, -74], label: 'IT services exports: India → US' }
];

const tone = (pct?: number) => {
  if (pct == null) return '#64748b';
  if (pct >= 1) return '#00b386';
  if (pct >= 0) return '#34d399';
  if (pct > -1) return '#f87171';
  return '#dc2626';
};

const icon = (color: string, label: string) =>
  L.divIcon({
    className: 'vt-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center">
      <span style="width:14px;height:14px;border-radius:50%;background:${color};border:2px solid rgba(255,255,255,.85);box-shadow:0 0 10px ${color}"></span>
      <span style="margin-top:2px;padding:1px 6px;border-radius:999px;background:rgba(10,14,26,.85);color:#fff;font:700 10px/1.4 ui-monospace,monospace;white-space:nowrap">${label}</span>
    </div>`,
    iconSize: [70, 34],
    iconAnchor: [35, 8]
  });

/** Follows the app theme class on <html> so the basemap matches light/dark mode. */
function useLightTheme() {
  const read = () => document.documentElement.classList.contains('light-theme');
  const [light, setLight] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setLight(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return light;
}

const FILTERS = ['All', 'Gaining', 'Falling'] as const;

export const GlobalHeatmap: React.FC<Props> = ({ onSelectSymbol }) => {
  const map = useApi(() => api.heatmap(), [], 120000);
  const [code, setCode] = useState('IN');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [lanes, setLanes] = useState(true);
  const light = useLightTheme();
  const country = COUNTRIES.find((c) => c.code === code)!;
  const live = useMemo(() => map.data?.countries ?? {}, [map.data]);
  const q = live[code];
  const news = useApi(() => api.newsSearch(`${country.name} economy markets`, 6), [code]);

  const visible = useMemo(
    () =>
      COUNTRIES.filter((c) => {
        const p = live[c.code]?.change_pct;
        if (filter === 'Gaining') return p != null && p >= 0;
        if (filter === 'Falling') return p != null && p < 0;
        return true;
      }),
    [live, filter]
  );

  const ranked = useMemo(
    () => COUNTRIES.filter((c) => live[c.code]).sort((a, b) => live[b.code].change_pct - live[a.code].change_pct),
    [live]
  );

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Globe className="w-5 h-5" />}
          title="Global Markets Map"
          subtitle="Benchmark index moves by country, coloured by today’s change, with each market’s links to Indian sectors"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented options={FILTERS} value={filter} onChange={setFilter} />
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input type="checkbox" checked={lanes} onChange={(e) => setLanes(e.target.checked)} /> Show trade lanes
          </label>
          <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)] ml-auto">
            {[['≤ −1%', '#dc2626'], ['< 0%', '#f87171'], ['≥ 0%', '#34d399'], ['≥ 1%', '#00b386']].map(([l, c]) => (
              <span key={l} className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: c }} />{l}</span>
            ))}
          </div>
        </div>
      </div>

      {map.error && !map.data && <ErrorState message={`Global index data unavailable: ${map.error}`} onRetry={map.reload} />}

      <div className="grid lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 groww-card overflow-hidden h-[460px] sm:h-[540px] relative z-0">
          <MapContainer center={[22, 60]} zoom={2} minZoom={2} worldCopyJump className="h-full w-full">
            <TileLayer
              key={light ? 'light' : 'dark'}
              attribution="Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors"
              url={`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${light ? 'Light' : 'Dark'}_Gray_Base/MapServer/tile/{z}/{y}/{x}`}
              maxZoom={16}
            />
            {lanes &&
              TRADE_LANES.map((l) => (
                <Polyline key={l.id} positions={[l.from, l.to]} pathOptions={{ color: '#6366f1', weight: 2, dashArray: '6 6', opacity: 0.7 }}>
                  <Tooltip sticky>{l.label}</Tooltip>
                </Polyline>
              ))}
            {visible.map((c) => {
              const lq = live[c.code];
              return (
                <Marker
                  key={c.code}
                  position={[c.lat, c.lng]}
                  icon={icon(tone(lq?.change_pct), `${c.code} ${lq ? lq.change_pct_str : '—'}`)}
                  eventHandlers={{ click: () => setCode(c.code) }}
                >
                  <Popup>
                    <strong>{c.name}</strong>
                    <br />
                    {c.index}: {lq ? `${formatNumber(lq.price)} (${lq.change_pct_str})` : 'no data'}
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>
        </div>

        <div className="space-y-5">
          <div className="groww-card p-5 space-y-3 fade-up" key={code}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold">{country.name}</h3>
              {q && <span className="chip">{q.market_state === 'OPEN' ? 'Open' : 'Closed'}</span>}
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">{country.index}</div>
              {q ? (
                <div className="text-2xl font-mono font-bold tabular-nums">
                  {formatNumber(q.price)} <Change value={q.change_pct} text={q.change_pct_str} className="text-sm" />
                </div>
              ) : (
                <div className="text-sm text-[var(--text-muted)]">{map.data ? 'No live quote' : 'Loading…'}</div>
              )}
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{country.link}</p>
            <div className="flex flex-wrap gap-1.5">
              {country.sectors.map((s) => <span key={s} className="chip">{s}</span>)}
            </div>
            {country.stocks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {country.stocks.map((s) => (
                  <button key={s} onClick={() => onSelectSymbol(s)} className="chip hover:text-brand">{s}</button>
                ))}
              </div>
            )}
            {q && (
              <button onClick={() => onSelectSymbol(q.symbol)} className="btn-ghost text-xs w-full flex items-center justify-center gap-1.5">
                <LineChart className="w-3.5 h-3.5" /> Open {country.index} chart
              </button>
            )}
          </div>

          <div className="groww-card p-5 space-y-2.5">
            <h3 className="font-bold text-sm">Latest from {country.name}</h3>
            {!news.data && !news.error && <SkeletonRows rows={3} className="h-8" />}
            {news.data?.items.length === 0 && <p className="text-xs text-[var(--text-muted)]">No recent headlines.</p>}
            {news.data?.items.slice(0, 5).map((n) => (
              <a key={n.id} href={n.link} target="_blank" rel="noopener noreferrer" className="block text-xs hover:text-brand">
                <span className="font-semibold leading-snug">{n.title}</span>
                <span className="text-[var(--text-muted)]"> · {n.source} · {timeAgo(n.published)} <ExternalLink className="w-3 h-3 inline" /></span>
              </a>
            ))}
          </div>
        </div>
      </div>

      <div className="groww-card p-5 space-y-3">
        <h3 className="font-bold text-sm">Today’s ranking</h3>
        {!map.data ? <SkeletonRows rows={2} className="h-8" /> : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {ranked.map((c) => (
              <button
                key={c.code}
                onClick={() => setCode(c.code)}
                className={`card-inner p-2.5 text-left ${c.code === code ? 'border-[var(--brand)]' : ''}`}
              >
                <div className="text-[11px] font-semibold truncate">{c.name}</div>
                <Change value={live[c.code].change_pct} text={live[c.code].change_pct_str} icon={false} className="text-xs" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
