import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Bot,
  Brain,
  Calculator,
  CandlestickChart,
  Database,
  DollarSign,
  Flame,
  Globe,
  History,
  Layers,
  LayoutDashboard,
  Network,
  Newspaper,
  Pause,
  Play,
  Radio,
  Rocket,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  X
} from 'lucide-react';
import { HeaderTicker } from './components/common/HeaderTicker';
import { VoiceAssistant } from './components/common/VoiceAssistant';
import { InstallApp } from './components/common/InstallApp';
import type { SearchableAsset } from './components/common/GlobalSearchModal';
import { ExecutiveMasterDashboard } from './components/modules/master/ExecutiveMasterDashboard';
import { GrowwDashboard } from './components/modules/stocks/GrowwDashboard';
import { StockDetailView } from './components/modules/stocks/StockDetailView';
import { NewsHub } from './components/modules/news/NewsHub';
import { NewsCard } from './components/modules/news/NewsCard';
import { api } from './services/api';
import { useApi } from './hooks/useApi';
import { clockTime } from './lib/format';
import { ErrorState, SkeletonRows } from './components/ui';

// Heavier modules (graph, map, calculators) load on first visit to keep the initial bundle small.
const CausalGraphFlow = lazy(() => import('./components/modules/risk/CausalGraphFlow').then((m) => ({ default: m.CausalGraphFlow })));
const GlobalHeatmap = lazy(() => import('./components/modules/risk/GlobalHeatmap').then((m) => ({ default: m.GlobalHeatmap })));
const FinancialCalculatorsHub = lazy(() => import('./components/modules/calculators/FinancialCalculatorsHub').then((m) => ({ default: m.FinancialCalculatorsHub })));
const SupplyChainExplorer = lazy(() => import('./components/modules/risk/SupplyChainExplorer').then((m) => ({ default: m.SupplyChainExplorer })));
const PortfolioStressTester = lazy(() => import('./components/modules/risk/PortfolioStressTester').then((m) => ({ default: m.PortfolioStressTester })));
const CurrencyConverterHub = lazy(() => import('./components/modules/forex/CurrencyConverterHub').then((m) => ({ default: m.CurrencyConverterHub })));
const CommoditiesExchange = lazy(() => import('./components/modules/commodities/CommoditiesExchange').then((m) => ({ default: m.CommoditiesExchange })));
const IPOsHub = lazy(() => import('./components/modules/ipo/IPOsHub').then((m) => ({ default: m.IPOsHub })));
const CausalBrainHub = lazy(() => import('./components/modules/brain/CausalBrainHub').then((m) => ({ default: m.CausalBrainHub })));
const AllStocks = lazy(() => import('./components/modules/stocks/AllStocks').then((m) => ({ default: m.AllStocks })));
const MyHistory = lazy(() => import('./components/modules/history/MyHistory').then((m) => ({ default: m.MyHistory })));
const TechnicalScreens = lazy(() => import('./components/modules/stocks/TechnicalScreens').then((m) => ({ default: m.TechnicalScreens })));
const PaperTrading = lazy(() => import('./components/modules/paper/PaperTrading').then((m) => ({ default: m.PaperTrading })));
const AIChatAssistant = lazy(() => import('./components/modules/ai-assistant/AIChatAssistant').then((m) => ({ default: m.AIChatAssistant })));

const TABS = [
  { key: 'masterDashboard', label: 'Dashboard', icon: Sparkles },
  { key: 'dashboard', label: 'Explore Stocks', icon: LayoutDashboard },
  { key: 'allStocks', label: 'All Stocks', icon: Database },
  { key: 'news', label: 'News Radar', icon: Newspaper },
  { key: 'causal', label: 'Causal DAG', icon: Network },
  { key: 'brain', label: 'Causal Brain', icon: Brain },
  { key: 'ipos', label: 'IPOs', icon: Rocket },
  { key: 'commodities', label: 'Commodities', icon: Flame },
  { key: 'currency', label: 'FX & Currency', icon: DollarSign },
  { key: 'heatmap', label: 'Heatmap', icon: Globe },
  { key: 'screens', label: 'Screeners', icon: ScanSearch },
  { key: 'supply', label: 'Supply Chain', icon: Layers },
  { key: 'portfolio', label: 'Portfolio Stress', icon: ShieldAlert },
  { key: 'paper', label: 'Paper Trading', icon: CandlestickChart },
  { key: 'calcHub', label: 'Calculators', icon: Calculator },
  { key: 'chat', label: 'AI Assistant', icon: Bot },
  { key: 'history', label: 'My History', icon: History }
] as const;

type TabKey = (typeof TABS)[number]['key'] | 'stockDetail';
const TAB_KEYS = new Set<string>([...TABS.map((t) => t.key), 'stockDetail']);
const TAB_ALIASES: Record<string, TabKey> = { stocks: 'dashboard', calculators: 'calcHub', 'ipo-hub': 'ipos', 'risk-brain': 'brain', 'paper-trading': 'paper', practice: 'paper', screener: 'screens', scanner: 'screens', technicals: 'screens' };

function readUrl(): { tab: TabKey; symbol: string } {
  const p = new URLSearchParams(window.location.search);
  const raw = p.get('tab') ?? 'masterDashboard';
  const tab = (TAB_ALIASES[raw] ?? (TAB_KEYS.has(raw) ? raw : 'masterDashboard')) as TabKey;
  return { tab, symbol: (p.get('symbol') || 'RELIANCE').toUpperCase() };
}

export function App() {
  const initial = useMemo(readUrl, []);
  const [activeTab, setActiveTab] = useState<TabKey>(initial.tab);
  const [selectedSymbol, setSelectedSymbol] = useState(initial.symbol);
  const [simQuery, setSimQuery] = useState<string>('');
  const [streamOn, setStreamOn] = useState(true);
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [toast, setToast] = useState<{ title: string; source: string } | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('vittiya_theme') === 'light' ? 'light' : 'dark'
  );

  // One shared live news feed (sidebar, alerts, News Radar), refreshed every 3 minutes
  const news = useApi(() => api.news('ALL', 'ALL', 120), [], streamOn ? 180000 : undefined);
  const seenIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    const items = news.data?.items;
    if (!items) return;
    if (seenIds.current === null) {
      seenIds.current = new Set(items.map((i) => i.id));
      return;
    }
    const fresh = items.filter((i) => !seenIds.current!.has(i.id));
    fresh.forEach((i) => seenIds.current!.add(i.id));
    const important = fresh.find((i) => i.impactSeverity === 'HIGH') ?? fresh[0];
    if (important && streamOn) {
      setToast({ title: important.title, source: important.source });
      const t = setTimeout(() => setToast(null), 6000);
      return () => clearTimeout(t);
    }
  }, [news.data, streamOn]);

  useEffect(() => {
    localStorage.setItem('vittiya_theme', theme);
    document.documentElement.classList.toggle('light-theme', theme === 'light');
  }, [theme]);

  // Keep the URL shareable: ?tab=...&symbol=...
  useEffect(() => {
    const p = new URLSearchParams();
    if (activeTab !== 'masterDashboard') p.set('tab', activeTab);
    if (activeTab === 'stockDetail') p.set('symbol', selectedSymbol);
    const qs = p.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeTab, selectedSymbol]);

  const navigate = useCallback((tab: string) => {
    const key = (TAB_ALIASES[tab] ?? tab) as TabKey;
    if (TAB_KEYS.has(key)) setActiveTab(key);
  }, []);

  const selectStock = useCallback((symbol: string) => {
    setSelectedSymbol(symbol.toUpperCase());
    setActiveTab('stockDetail');
  }, []);

  const selectAsset = useCallback(
    (asset: SearchableAsset) => {
      if (asset.category === 'IPOS') setActiveTab('ipos');
      else selectStock(asset.symbol);
    },
    [selectStock]
  );

  const simulateHeadline = useCallback((headline: string) => {
    setSimQuery(headline);
    setActiveTab('causal');
  }, []);

  // What the agent can do on screen (voice and chat).
  const handlers = useMemo(
    () => ({ navigate, selectStock, setTheme: (t: 'dark' | 'light') => setTheme(t), simulate: simulateHeadline }),
    [navigate, selectStock, simulateHeadline]
  );

  const sources = useMemo(() => {
    const counts: Record<string, number> = {};
    news.data?.items.forEach((i) => (counts[i.source] = (counts[i.source] ?? 0) + 1));
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([s]) => s);
  }, [news.data]);

  const wire = useMemo(
    () => (news.data?.items ?? []).filter((n) => sourceFilter === 'ALL' || n.source === sourceFilter).slice(0, 25),
    [news.data, sourceFilter]
  );

  const showSidebar = activeTab !== 'chat' && activeTab !== 'news' && activeTab !== 'history' && activeTab !== 'paper' && activeTab !== 'heatmap' && activeTab !== 'screens';

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col selection:bg-[var(--brand)] selection:text-[#04110D]">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm groww-card p-4 flex gap-3 fade-up" role="status">
          <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-brand flex items-center justify-center shrink-0">
            <BellRing className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-brand">New headline · {toast.source}</div>
            <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{toast.title}</p>
          </div>
          <button onClick={() => setToast(null)} aria-label="Dismiss" className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="sticky top-0 z-40">
        <HeaderTicker
          onSelectAsset={selectAsset}
          onLogoClick={() => setActiveTab('masterDashboard')}
          onNavigateTab={navigate}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          alerts={news.data?.items ?? []}
        />
        <nav className="bg-[var(--bg-subnav)] border-b border-[var(--border-color)] backdrop-blur-xl" aria-label="Modules">
          <div className="max-w-[1800px] mx-auto px-4 sm:px-6 py-2 flex items-center gap-1 overflow-x-auto scrollbar-none">
            {TABS.map(({ key, label, icon: Icon }) => {
              const active = activeTab === key || (key === 'dashboard' && activeTab === 'stockDetail');
              return (
                <button
                  key={key}
                  onClick={() => setActiveTab(key)}
                  aria-current={active ? 'page' : undefined}
                  className={`groww-pill-tab shrink-0 flex items-center gap-1.5 ${active ? 'groww-pill-tab-active' : 'groww-pill-tab-inactive'}`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              );
            })}
            <div className="ml-auto pl-2"><InstallApp compact /></div>
          </div>
        </nav>
      </div>

      <div className="flex-1 flex flex-col xl:flex-row max-w-[1800px] w-full mx-auto p-4 sm:p-6 gap-6">
        <main className="flex-1 min-w-0 flex flex-col gap-6" key={activeTab}>
          <Suspense fallback={<SkeletonRows rows={4} className="h-40" />}>
          {activeTab === 'masterDashboard' && (
            <ExecutiveMasterDashboard onNavigateTab={navigate} onSelectStock={selectStock} news={news.data?.items ?? []} />
          )}
          {activeTab === 'dashboard' && <GrowwDashboard onSelectStock={selectStock} onNavigateTab={navigate} />}
          {activeTab === 'stockDetail' && <StockDetailView symbol={selectedSymbol} onBack={() => setActiveTab('dashboard')} />}
          {activeTab === 'brain' && <CausalBrainHub onSimulate={simulateHeadline} onSelectStock={selectStock} />}
          {activeTab === 'causal' && <CausalGraphFlow initialQuery={simQuery} onSelectStock={selectStock} />}
          {activeTab === 'allStocks' && <AllStocks onSelectStock={selectStock} />}
          {activeTab === 'ipos' && <IPOsHub />}
          {activeTab === 'news' && (
            <NewsHub
              feed={news.data}
              error={news.error}
              updatedAt={news.updatedAt}
              onReload={news.reload}
              onSelectStock={selectStock}
              onSimulate={simulateHeadline}
            />
          )}
          {activeTab === 'commodities' && <CommoditiesExchange onSelectSymbol={selectStock} />}
          {activeTab === 'currency' && <CurrencyConverterHub />}
          {activeTab === 'heatmap' && <GlobalHeatmap onSelectSymbol={selectStock} />}
          {activeTab === 'screens' && <TechnicalScreens onSelectStock={selectStock} />}
          {activeTab === 'supply' && <SupplyChainExplorer onSelectStock={selectStock} />}
          {activeTab === 'portfolio' && <PortfolioStressTester onSelectStock={selectStock} />}
          {activeTab === 'paper' && <PaperTrading onSelectStock={selectStock} onNavigateTab={navigate} />}
          {activeTab === 'calcHub' && <FinancialCalculatorsHub />}
          {activeTab === 'chat' && <AIChatAssistant onNavigateTab={navigate} onSelectStock={selectStock} handlers={handlers} />}
          {activeTab === 'history' && <MyHistory onNavigateTab={navigate} onSelectStock={selectStock} />}
          </Suspense>
        </main>

        {showSidebar && (
          <aside className="w-full xl:w-[380px] shrink-0 xl:sticky xl:top-[120px] xl:self-start groww-card p-4 flex flex-col xl:max-h-[calc(100vh-140px)]">
            <div className="shrink-0 flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <Radio className={`w-4 h-4 ${streamOn ? 'text-[var(--down)] pulse-glow' : 'text-[var(--text-muted)]'}`} />
                <div>
                  <h3 className="text-sm font-bold">Live Market Wire</h3>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {news.updatedAt ? `Updated ${clockTime(news.updatedAt)}` : 'Connecting…'} · auto-refresh 3 min
                  </p>
                </div>
              </div>
              <button
                onClick={() => setStreamOn((s) => !s)}
                className="btn-ghost text-[11px] px-2.5 py-1 flex items-center gap-1"
                aria-pressed={streamOn}
              >
                {streamOn ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {streamOn ? 'Pause' : 'Resume'}
              </button>
            </div>

            <div className="shrink-0 flex items-center gap-1 overflow-x-auto scrollbar-none py-3">
              {['ALL', ...sources].map((s) => (
                <button
                  key={s}
                  onClick={() => setSourceFilter(s)}
                  className={`groww-pill-tab pill-sm shrink-0 ${sourceFilter === s ? 'groww-pill-tab-active' : 'groww-pill-tab-inactive'}`}
                >
                  {s === 'ALL' ? 'All sources' : s}
                </button>
              ))}
            </div>

            <div className="space-y-2.5 overflow-y-auto pr-1 max-h-[640px] xl:max-h-none min-h-0 flex-1">
              {news.error && !news.data && <ErrorState compact message="News feed unavailable" onRetry={news.reload} />}
              {!news.data && !news.error && <SkeletonRows rows={5} className="h-24" />}
              {wire.map((n) => (
                <NewsCard key={n.id} item={n} compact />
              ))}
            </div>
            <button onClick={() => setActiveTab('news')} className="shrink-0 mt-3 btn-ghost text-xs w-full">
              Open full News Radar →
            </button>
          </aside>
        )}
      </div>

      <VoiceAssistant handlers={handlers} />

      <footer className="border-t border-[var(--border-color)] py-5 px-6 text-[11px] text-[var(--text-muted)]">
        <div className="max-w-[1800px] mx-auto flex flex-col sm:flex-row justify-between gap-2">
          <span>VITTIYA · Market intelligence for research and education. Not investment advice.</span>
          <span>Prices via Yahoo Finance (exchange delays apply) · News via publisher RSS feeds</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
