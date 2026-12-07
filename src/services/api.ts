/**
 * Typed client for the VITTIYA backend (FastAPI).
 *
 * In development Vite proxies `/api` to http://localhost:8000. In production the
 * API is served from the same origin, or from VITE_API_BASE_URL when the backend
 * is hosted separately.
 */

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  // A caller's signal (for example the voice assistant cancelling a question) and the timeout both end the request.
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = await res.json();
        detail = body?.detail ?? detail;
      } catch {
        /* ignore non-JSON errors */
      }
      throw new ApiError(res.status, typeof detail === 'string' ? detail : 'Request failed');
    }
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === 'AbortError') throw new ApiError(0, outer?.aborted ? 'Cancelled' : 'Request timed out');
    throw new ApiError(0, 'Cannot reach the VITTIYA API');
  } finally {
    clearTimeout(timer);
  }
}

const get = <T>(path: string) => request<T>(path);
const put = <T>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });
const post = <T>(path: string, body: unknown, timeoutMs?: number, signal?: AbortSignal) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body), signal }, timeoutMs);

/* ------------------------------------------------------------------ types */

export type MarketState = 'OPEN' | 'CLOSED';

export interface Quote {
  symbol: string;
  yf_symbol: string;
  price: number;
  prev_close: number;
  change: number;
  change_pct: number;
  change_str: string;
  change_pct_str: string;
  is_positive: boolean;
  sparkline: number[];
  last_trade: number | null;
  market_state: MarketState;
  stale?: boolean;
}

export interface TickerStripItem extends Quote {
  key: string;
  label: string;
  fmt: 'inr_index' | 'index' | 'usd_bbl' | 'usd_oz' | 'inr_fx';
  venue: string;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface StockDetail {
  symbol: string;
  yf_symbol: string;
  name: string;
  short_name?: string;
  currency: string;
  exchange?: string;
  instrument_type?: string;
  price?: number;
  prev_close?: number;
  change?: number;
  change_pct?: number;
  change_str?: string;
  change_pct_str?: string;
  is_positive?: boolean;
  day_high?: number;
  day_low?: number;
  volume?: number;
  high_52w?: number;
  low_52w?: number;
  last_trade?: number;
  market_state: MarketState;
  candles: Candle[];
  performance: Record<string, number>;
  avg_volume_50d?: number;
  volatility_1y?: number;
  dividends: { date: number; amount: number }[];
  stale?: boolean;
}

export interface CandleSeries {
  symbol: string;
  timeframe: string;
  interval: string;
  name: string;
  currency: string;
  candles: Candle[];
  quote?: { price: number; prev_close: number; change_pct_str: string; is_positive: boolean } | null;
  stale?: boolean;
}

export interface SearchResult {
  symbol: string;
  yf_symbol: string;
  name: string;
  exchange?: string;
  type?: string;
  sector?: string;
}

export interface OverviewStock extends Quote {
  name: string;
  sector: string;
}

export interface MarketOverview {
  indices: (Quote & { label: string })[];
  stocks: OverviewStock[];
  gainers: OverviewStock[];
  losers: OverviewStock[];
  movers: OverviewStock[];
  sectors: { name: string; count: number; change_pct: number; top: { symbol: string; change_pct: number } }[];
  breadth: { advances: number; declines: number; total: number };
  stale: boolean;
  as_of: number;
}

export interface CommodityQuote extends Quote {
  id: string;
  name: string;
  yf: string;
  unit: string;
  category: 'Energy' | 'Precious Metals' | 'Industrial Metals' | 'Agriculture';
  exposure: string[];
  range_low: number | null;
  range_high: number | null;
}

export interface FxQuote extends Quote {
  code: string;
  name: string;
  flag: string;
}

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  published: number | null;
  category: string;
  scope: 'Local (India)' | 'Global' | 'Glocal';
  impactSeverity: 'HIGH' | 'MEDIUM' | 'LOW';
  sentimentScore: number;
  sentimentLabel: string;
  firstOrder: string | null;
  secondOrder: string | null;
  thirdOrder: string | null;
  affectedSectors: string[];
  relatedStocks: string[];
  connectionSummary: string | null;
}

export interface NewsFeed {
  items: NewsArticle[];
  total: number;
  categories: Record<string, number>;
  market_mood: number;
  stale: boolean;
  as_of: number;
}

export interface IPO {
  id: string;
  companyName: string;
  symbol: string;
  category: 'Mainboard' | 'SME';
  status: 'ACTIVE' | 'UPCOMING' | 'CLOSED' | 'LISTED';
  sector?: string | null;
  priceBand?: string | null;
  lotSize?: string | null;
  minInvestment?: string | null;
  issueSize?: string | null;
  gmp?: string | null;
  gmpPercentage?: string | null;
  estListingPrice?: string | null;
  gmpUpdated?: string | null;
  subscriptionTimes?: string | null;
  biddingDates?: string | null;
  allotmentDate?: string | null;
  listingDate?: string | null;
  listingReturns?: string | null;
  isLastDay?: boolean;
  url?: string | null;
  causalSectorImpact?: string;
  signal: string;
}

export interface IPOFeed {
  items: IPO[];
  source: 'live' | 'unavailable';
  as_of?: string;
  stale?: boolean;
  notice?: string;
  attribution?: { label: string; url: string };
}

export interface SimNode {
  id: string;
  label: string;
  type: string;
  impactDirection: 'UP' | 'DOWN';
  impact: number;
  description: string;
  confidence: number;
  x: number;
  y: number;
  stocks: string[];
}

export interface SimEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  why: string;
  weight: number;
}

export interface SimSector {
  id: string;
  label: string;
  impact: number;
  direction: 'UP' | 'DOWN';
  hops: number;
  lag_days: number;
  stocks: string[];
  drivers: { from: string; why: string; contribution: number }[];
}

export interface Simulation {
  query: string;
  matched: boolean;
  message?: string;
  drivers?: { id: string; label: string }[];
  shocks?: { node: string; label: string; direction: number; magnitude: number }[];
  summary?: string;
  scores?: { impact: number; risk: number; opportunity: number; confidence: number };
  formula?: Record<string, string>;
  sectors?: SimSector[];
  winners?: SimSector[];
  losers?: SimSector[];
  nodes?: SimNode[];
  edges?: SimEdge[];
}

export interface LiveScenario {
  headline: string;
  source: string;
  link: string;
  published: number | null;
  sentimentScore: number;
  simulation: Pick<Simulation, 'summary' | 'scores' | 'winners' | 'losers' | 'shocks'>;
}

export interface StressRow {
  symbol: string;
  qty?: number;
  price?: number;
  currency?: string | null;
  change_pct_str?: string;
  value?: number;
  avg_price?: number | null;
  unrealised_pnl?: number | null;
  beta?: number | null;
  sector_node?: string;
  scenario_move_pct?: number;
  scenario_pnl?: number;
  error?: string;
}

export interface StressResult {
  scenario: string;
  scores?: Simulation['scores'];
  holdings: StressRow[];
  portfolio_value: number;
  scenario_pnl: number;
  scenario_pct: number;
  method: string;
}

export interface HeatmapStock {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  change_pct: number;
  value_traded: number;
  sparkline: number[];
  /** Symbol to open when it differs from the tile label (world indices). */
  ticker?: string;
  /** Shown before prices; defaults to ₹ (empty for index points). */
  price_prefix?: string;
  /** Replaces the traded-value line in the hover card. */
  note?: string;
  market_state?: MarketState;
}

export interface StockHeatmap {
  index: string;
  index_name: string;
  indices: { key: string; name: string }[];
  items: HeatmapStock[];
  sectors: { sector: string; count: number; advancers: number; decliners: number; change_pct: number }[];
  advancers: number;
  decliners: number;
  unchanged: number;
  market_state: MarketState;
  session_date: string | null;
  as_of: number;
  size_basis: string;
  source: string;
}

export interface ScreenRow {
  symbol: string;
  name: string;
  sector: string;
  index: string;
  price: number;
  change_pct: number;
  rsi: number | null;
  macd: number;
  macd_signal: number;
  high_20d: number;
  low_20d: number;
  high_52w: number;
  low_52w: number;
  volume: number;
  vol_ratio: number | null;
  sma50: number | null;
  sma200: number | null;
  date: string;
  closes: number[];
  screens: string[];
  market_state?: MarketState;
}

export interface ScreensData {
  rows: ScreenRow[];
  screens: { key: string; title: string; tone: 'bullish' | 'bearish' | 'neutral'; desc: string; count: number }[];
  scanned: number;
  universe_size: number;
  universe: string;
  as_of: number;
  stale: boolean;
  market_state: MarketState;
  method: string;
  source: string;
}

export interface PaperReview {
  as_of: string;
  score: number;
  grade: string;
  metrics: Record<string, number | string | null>;
  benchmark: { name: string; from: number; now: number; return_pct: number | null } | null;
  habits: Record<string, number>;
  positions: { symbol: string; name: string; qty: number; avg: number; price: number; value: number; pnl: number; pnl_pct: number | null; industry: string | null; market_state?: string }[];
  industry_mix: Record<string, number | null>;
  recent_closed: { sym: string; qty: number; pnl: number; return_pct: number | null; days_held: number; at: number }[];
  strengths: string[];
  improvements: string[];
  method: string;
}

export interface ChatReply {
  reply: string;
  tab?: string | null;
  tabName?: string | null;
  symbol?: string;
  tools_used: string[];
  steps?: AgentStep[];
  elapsed?: number;
  model?: string;
  notice?: string;
  actions?: AppAction[];
  team?: AgentTeam;
}

/** The two models behind an answer: one drafts it, a model from another family checks it. */
export interface AgentTeam {
  drafter?: string | null;
  reviewer?: string | null;
  verdict?: 'ok' | 'revised' | 'kept' | 'unavailable' | null;
}

/** Something the agent asked the app to do on the user's screen. */
export type AppAction =
  | { type: 'open_tab'; tab: string }
  | { type: 'open_stock'; symbol: string }
  | { type: 'paper_order'; symbol: string; side: 'BUY' | 'SELL'; qty: number }
  | { type: 'watchlist'; symbol: string; action: 'add' | 'remove' }
  | { type: 'run_scenario'; scenario: string }
  | { type: 'set_theme'; theme: 'dark' | 'light' };

export interface AgentStep { tool: string; label: string; detail: string; ok: boolean; seconds: number }

export interface HistoryEntry {
  kind: string;
  title: string;
  detail?: Record<string, unknown> | null;
  at: number;
}

export interface ListedStock {
  symbol: string;
  name: string;
  board: 'Mainboard' | 'SME';
  listed_on: string | null;
  isin: string | null;
  face_value: number | null;
  industry: string | null;
  market: 'india' | 'us';
  exchange: string;
  exchanges: string[];
  currency: string;
  /** Symbol to use for live quotes and the stock detail page. */
  quote_symbol: string;
  last?: {
    open?: number | null; high?: number | null; low?: number | null; close: number | null; prev_close: number | null;
    change_pct: number | null; volume: number; turnover: number; trades?: number;
  } | null;
}

export interface MarketMover { symbol: string; quote_symbol: string; name: string; board: string; close: number; change_pct: number }

export interface StockUniverse {
  items: ListedStock[];
  total: number;
  page: number;
  pages: number;
  size: number;
  session_date: string | null;
  market_key: 'india' | 'us';
  exchanges: string[];
  turnover_unit: string;
  industries: [string, number][];
  market: {
    listed: number; by_exchange: Record<string, number>; mainboard: number; sme: number; traded: number;
    advancing: number; declining: number; unchanged: number;
    top_gainers: MarketMover[]; top_losers: MarketMover[];
  };
  source: string;
}

/* ------------------------------------------------------------- endpoints */

export const api = {
  health: () => get<{ status: string; llm: string | null; reviewer?: string | null; ipo_feed: string; state_store: string }>('/api/health'),
  tickerStrip: () =>
    get<{ items: TickerStripItem[]; venues: Record<string, boolean>; stale: boolean; as_of: number }>('/api/ticker-strip'),
  quotes: (symbols: string[]) =>
    get<{ quotes: Record<string, Quote>; stale: boolean; as_of: number }>(
      `/api/quotes?symbols=${encodeURIComponent(symbols.join(','))}`
    ),
  stock: (symbol: string) => get<StockDetail>(`/api/stock/${encodeURIComponent(symbol)}`),
  candles: (symbol: string, tf: string) =>
    get<CandleSeries>(`/api/candles/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(tf)}`),
  search: (q: string) => get<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  overview: () => get<MarketOverview>('/api/markets/overview'),
  commodities: () => get<{ items: CommodityQuote[]; stale: boolean; as_of: number }>('/api/commodities'),
  fx: () => get<{ items: FxQuote[]; stale: boolean; as_of: number }>('/api/fx'),
  heatmap: () =>
    get<{
      countries: Record<string, { symbol: string; price: number; change_pct: number; change_pct_str: string; market_state: MarketState }>;
      as_of: number;
    }>('/api/heatmap'),
  screens: () => get<ScreensData>('/api/screens'),
  stockHeatmap: (index: string) => get<StockHeatmap>(`/api/heatmap/stocks?index=${encodeURIComponent(index)}`),
  worldHeatmap: () => get<StockHeatmap & { open_count: number }>('/api/heatmap/world'),
  news: (category = 'ALL', scope = 'ALL', limit = 60) =>
    get<NewsFeed>(`/api/news?category=${encodeURIComponent(category)}&scope=${encodeURIComponent(scope)}&limit=${limit}`),
  newsSearch: (q: string, limit = 12) =>
    get<{ items: NewsArticle[]; stale: boolean }>(`/api/news/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  ipos: () => get<IPOFeed>('/api/ipos'),
  universe: (p: { q?: string; market?: string; exchange?: string; industry?: string; sort?: string; order?: string; page?: number; size?: number }) =>
    get<StockUniverse>(
      `/api/universe?${new URLSearchParams(
        Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])
      ).toString()}`
    ),
  simulate: (query: string, shocks?: { node: string; direction: number; magnitude: number }[]) =>
    post<Simulation>('/api/simulate', { query, shocks }),
  liveScenarios: () => get<{ scenarios: LiveScenario[]; as_of: number }>('/api/causal/live'),
  stress: (holdings: { symbol: string; qty: number; avg_price?: number }[], scenario: string) =>
    post<StressResult>('/api/portfolio/stress', { holdings, scenario }, 45000),
  getState: (code: string) =>
    get<{ data: Record<string, unknown> | null; updated_at: number }>(`/api/state/${encodeURIComponent(code)}`),
  putState: (code: string, data: Record<string, unknown>) =>
    put<{ ok: boolean; updated_at: number }>(`/api/state/${encodeURIComponent(code)}`, { data }),
  history: (code: string, limit = 100) =>
    get<{ items: HistoryEntry[] }>(`/api/history/${encodeURIComponent(code)}?limit=${limit}`),
  addHistory: (code: string, item: { kind: string; title: string; detail?: Record<string, unknown> }) =>
    post<{ ok: boolean; at: number }>(`/api/history/${encodeURIComponent(code)}`, item),
  clearHistory: (code: string) => del<{ ok: boolean }>(`/api/history/${encodeURIComponent(code)}`),
  paperReview: (paper: unknown) => post<PaperReview>('/api/paper/review', { paper }, 30000),
  chat: (messages: { role: 'user' | 'assistant'; content: string }[], code?: string, voice = false, signal?: AbortSignal) =>
    post<ChatReply>('/api/chat', { messages, code, voice }, 65000, signal),
  /** Speech to text (server-side Whisper). */
  transcribe: async (audio: Blob, lang?: string): Promise<string> => {
    const res = await fetch(`${BASE}/api/voice/transcribe${lang ? `?lang=${lang}` : ''}`, {
      method: 'POST',
      body: audio,
      headers: { 'Content-Type': audio.type || 'audio/webm' }
    });
    if (!res.ok) throw new ApiError(res.status, 'Transcription unavailable');
    return ((await res.json()) as { text: string }).text;
  },
  /** Natural text to speech: returns a WAV clip, or throws (429 when the free quota is used up). */
  speak: async (text: string, voice: string, signal?: AbortSignal): Promise<Blob> => {
    const res = await fetch(`${BASE}/api/voice/speak`, {
      method: 'POST',
      body: JSON.stringify({ text, voice }),
      headers: { 'Content-Type': 'application/json' },
      signal
    });
    if (!res.ok) throw new ApiError(res.status, 'Voice unavailable');
    return res.blob();
  }
};
