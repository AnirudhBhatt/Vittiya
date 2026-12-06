import React, { useState } from 'react';
import { Building2, Layers, LineChart, Network, Truck } from 'lucide-react';
import { api } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber, formatPrice } from '../../../lib/format';
import { Change, SectionHeader, Skeleton } from '../../ui';

interface Props {
  onSelectStock: (symbol: string) => void;
}

interface Input {
  name: string;
  /** Yahoo symbol of the traded proxy, when one exists. */
  proxy?: string;
  weight: 'HIGH' | 'MEDIUM' | 'LOW';
  /** Effect on margins when the input price rises. */
  onRise: 'HURTS' | 'HELPS';
}

interface Company {
  ticker: string;
  name: string;
  sector: string;
  model: string;
  inputs: Input[];
  suppliers: string[];
  customers: string[];
  revenueMix: Record<string, number>;
  risks: string[];
}

const COMPANIES: Company[] = [
  {
    ticker: 'MARUTI', name: 'Maruti Suzuki India', sector: 'Passenger vehicles',
    model: 'India’s largest car maker; buys steel, aluminium and electronics, sells mostly to domestic retail buyers financed by bank and NBFC loans.',
    inputs: [
      { name: 'Steel (iron ore proxy)', proxy: 'TIO=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'Aluminium', proxy: 'ALI=F', weight: 'MEDIUM', onRise: 'HURTS' },
      { name: 'Japanese yen (royalty, parts)', proxy: 'JPYINR=X', weight: 'MEDIUM', onRise: 'HURTS' }
    ],
    suppliers: ['Motherson', 'Bosch', 'Sona BLW', 'Exide'], customers: ['Retail buyers', 'Fleet operators', 'Export markets'],
    revenueMix: { India: 85, Exports: 15 }, risks: ['Semiconductor availability', 'Interest rates on auto loans', 'Rural demand']
  },
  {
    ticker: 'TATASTEEL', name: 'Tata Steel', sector: 'Metals',
    model: 'Integrated steelmaker in India and Europe; profits depend on the spread between steel prices and coking coal plus iron ore costs.',
    inputs: [
      { name: 'Iron ore', proxy: 'TIO=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'Coking coal (imported)', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'Natural gas (Europe)', proxy: 'NG=F', weight: 'MEDIUM', onRise: 'HURTS' }
    ],
    suppliers: ['Captive mines', 'Australian coal exporters', 'Indian Railways'], customers: ['Autos', 'Construction', 'Capital goods'],
    revenueMix: { India: 65, Europe: 30, Other: 5 }, risks: ['China steel exports', 'European energy costs', 'Safeguard duties']
  },
  {
    ticker: 'RELIANCE', name: 'Reliance Industries', sector: 'Energy & conglomerate',
    model: 'Refines imported crude into fuels and petrochemicals, plus Jio telecom and retail. Refining margins, not crude itself, drive the O2C segment.',
    inputs: [
      { name: 'Brent crude', proxy: 'BZ=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'US dollar', proxy: 'INR=X', weight: 'MEDIUM', onRise: 'HELPS' },
      { name: 'Natural gas', proxy: 'NG=F', weight: 'LOW', onRise: 'HELPS' }
    ],
    suppliers: ['Gulf and Russian crude', 'US ethane'], customers: ['Fuel retailers', 'Polymer users', 'Jio subscribers', 'Retail shoppers'],
    revenueMix: { O2C: 55, Retail: 25, Digital: 15, Other: 5 }, risks: ['Refining cracks', 'Telecom tariffs', 'Windfall taxes']
  },
  {
    ticker: 'ASIANPAINT', name: 'Asian Paints', sector: 'Consumer / chemicals',
    model: 'Decorative paints leader; around half of raw materials are crude-linked (monomers, solvents, titanium dioxide).',
    inputs: [
      { name: 'Brent crude (derivatives)', proxy: 'BZ=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'US dollar (imports)', proxy: 'INR=X', weight: 'MEDIUM', onRise: 'HURTS' }
    ],
    suppliers: ['Petrochemical makers', 'TiO2 importers'], customers: ['Households', 'Dealers', 'Projects'],
    revenueMix: { India: 88, International: 12 }, risks: ['Crude spikes', 'New competition', 'Housing cycle']
  },
  {
    ticker: 'INDIGO', name: 'InterGlobe Aviation (IndiGo)', sector: 'Aviation',
    model: 'Largest Indian airline; jet fuel is the biggest cost and aircraft leases are dollar-denominated.',
    inputs: [
      { name: 'Brent crude (jet fuel)', proxy: 'BZ=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'US dollar (leases)', proxy: 'INR=X', weight: 'HIGH', onRise: 'HURTS' }
    ],
    suppliers: ['Airbus', 'Pratt & Whitney', 'Oil marketing companies'], customers: ['Domestic travellers', 'International routes'],
    revenueMix: { Domestic: 72, International: 28 }, risks: ['Engine groundings', 'Fuel price', 'Fare caps']
  },
  {
    ticker: 'TCS', name: 'Tata Consultancy Services', sector: 'IT services',
    model: 'Exports software services, mostly billed in dollars, euros and pounds; costs are largely in rupees.',
    inputs: [
      { name: 'US dollar', proxy: 'INR=X', weight: 'HIGH', onRise: 'HELPS' },
      { name: 'British pound', proxy: 'GBPINR=X', weight: 'MEDIUM', onRise: 'HELPS' },
      { name: 'Euro', proxy: 'EURINR=X', weight: 'MEDIUM', onRise: 'HELPS' }
    ],
    suppliers: ['Talent pool', 'Cloud partners'], customers: ['US banks and retailers', 'UK and European enterprises'],
    revenueMix: { 'North America': 50, UK: 16, Europe: 15, Other: 19 }, risks: ['US tech budgets', 'Visa rules', 'Wage inflation']
  },
  {
    ticker: 'HINDALCO', name: 'Hindalco Industries', sector: 'Metals',
    model: 'Aluminium and copper producer in India plus Novelis rolled products globally; earns more when LME prices rise.',
    inputs: [
      { name: 'Aluminium (LME)', proxy: 'ALI=F', weight: 'HIGH', onRise: 'HELPS' },
      { name: 'Copper', proxy: 'HG=F', weight: 'MEDIUM', onRise: 'HELPS' },
      { name: 'Coal and power', weight: 'MEDIUM', onRise: 'HURTS' }
    ],
    suppliers: ['Captive bauxite and coal', 'Imported copper concentrate'], customers: ['Beverage cans', 'Autos', 'Power'],
    revenueMix: { Novelis: 60, 'India aluminium': 22, Copper: 18 }, risks: ['LME prices', 'Global can demand', 'Energy costs']
  },
  {
    ticker: 'HINDUNILVR', name: 'Hindustan Unilever', sector: 'FMCG',
    model: 'Household and personal care leader; palm oil, crude-linked packaging and tea are key inputs.',
    inputs: [
      { name: 'Palm oil (soybean oil proxy)', proxy: 'ZL=F', weight: 'HIGH', onRise: 'HURTS' },
      { name: 'Brent crude (packaging, LAB)', proxy: 'BZ=F', weight: 'MEDIUM', onRise: 'HURTS' }
    ],
    suppliers: ['Indonesian and Malaysian palm', 'Packaging makers'], customers: ['Kirana stores', 'Modern trade', 'E-commerce'],
    revenueMix: { India: 100 }, risks: ['Rural demand', 'Commodity inflation', 'Price cuts by rivals']
  }
];

export const SupplyChainExplorer: React.FC<Props> = ({ onSelectStock }) => {
  const [ticker, setTicker] = useState(COMPANIES[0].ticker);
  const company = COMPANIES.find((c) => c.ticker === ticker)!;
  const proxies = company.inputs.map((i) => i.proxy).filter(Boolean) as string[];
  const live = useApi(() => api.quotes([company.ticker, ...proxies]), [ticker], 60000);
  const own = live.data?.quotes[company.ticker];

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6">
        <SectionHeader
          icon={<Network className="w-5 h-5" />}
          title="Supply Chain Explorer"
          subtitle="How major Indian companies depend on commodities, currencies, suppliers and customers, with live prices for each input"
        />
      </div>

      <div className="grid lg:grid-cols-4 gap-5">
        <div className="space-y-2 lg:max-h-[640px] lg:overflow-y-auto">
          {COMPANIES.map((c) => (
            <button
              key={c.ticker}
              onClick={() => setTicker(c.ticker)}
              className={`w-full groww-card p-3.5 text-left transition-colors ${c.ticker === ticker ? 'border-[var(--brand)] bg-[var(--brand-soft)]' : 'hover:border-[var(--border-strong)]'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm truncate">{c.name}</span>
                <span className="chip">{c.ticker}</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{c.sector}</div>
            </button>
          ))}
        </div>

        <div className="lg:col-span-3 space-y-5 fade-up" key={ticker}>
          <div className="groww-card p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg flex items-center gap-2"><Building2 className="w-5 h-5 text-brand" /> {company.name}</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-2xl leading-relaxed">{company.model}</p>
              </div>
              <div className="text-right">
                {own ? (
                  <>
                    <div className="text-xl font-mono font-bold tabular-nums">{formatPrice(own.price, 'INR')}</div>
                    <Change value={own.change_pct} text={own.change_pct_str} className="text-sm" />
                  </>
                ) : (
                  <Skeleton className="h-10 w-28" />
                )}
                <button onClick={() => onSelectStock(company.ticker)} className="btn-ghost text-xs mt-2 flex items-center gap-1 ml-auto">
                  <LineChart className="w-3.5 h-3.5" /> Stock details
                </button>
              </div>
            </div>
          </div>

          <div className="groww-card p-5 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[var(--warn)]" /> Input sensitivities (live)
            </h4>
            <div className="grid sm:grid-cols-3 gap-3">
              {company.inputs.map((inp) => {
                const q = inp.proxy ? live.data?.quotes[inp.proxy] : undefined;
                // A rising input that hurts margins is bad news; one that helps is good news.
                const good = q ? (inp.onRise === 'HELPS') === (q.change_pct >= 0) : undefined;
                return (
                  <div key={inp.name} className="card-inner p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold leading-snug">{inp.name}</span>
                      <span className={`chip ${inp.weight === 'HIGH' ? 'text-down' : ''}`}>{inp.weight}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      A rise {inp.onRise === 'HURTS' ? 'squeezes' : 'lifts'} margins
                    </div>
                    {inp.proxy ? (
                      q ? (
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span>{formatNumber(q.price, q.price < 10 ? 4 : 2, 'en-US')}</span>
                          <Change value={q.change_pct} text={q.change_pct_str} icon={false} />
                        </div>
                      ) : (
                        <Skeleton className="h-4 w-full" />
                      )
                    ) : (
                      <div className="text-[11px] text-[var(--text-muted)]">No exchange-traded proxy</div>
                    )}
                    {good !== undefined && (
                      <div className={`text-[11px] font-semibold ${good ? 'text-up' : 'text-down'}`}>
                        Today: {good ? 'tailwind' : 'headwind'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-5">
            <div className="groww-card p-5 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5"><Truck className="w-4 h-4" /> Key suppliers</h4>
              <ul className="space-y-1.5 text-xs">{company.suppliers.map((s) => <li key={s}>• {s}</li>)}</ul>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] pt-2">Customers</h4>
              <ul className="space-y-1.5 text-xs">{company.customers.map((s) => <li key={s}>• {s}</li>)}</ul>
            </div>
            <div className="groww-card p-5 space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">Revenue mix (approx.)</h4>
              {Object.entries(company.revenueMix).map(([k, v]) => (
                <div key={k} className="text-xs space-y-1">
                  <div className="flex justify-between"><span>{k}</span><span className="font-mono font-semibold">{v}%</span></div>
                  <div className="h-1.5 rounded-full bg-[var(--card-inner)]"><div className="h-full rounded-full bg-[var(--brand)]" style={{ width: `${v}%` }} /></div>
                </div>
              ))}
            </div>
            <div className="groww-card p-5 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">Watch-points</h4>
              <ul className="space-y-1.5 text-xs">{company.risks.map((s) => <li key={s}>• {s}</li>)}</ul>
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">Revenue mixes are rounded from recent annual reports and are indicative. Commodity proxies are front-month futures.</p>
        </div>
      </div>
    </div>
  );
};
