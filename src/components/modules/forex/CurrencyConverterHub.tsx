import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, DollarSign, Receipt } from 'lucide-react';
import { api } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { formatNumber, formatPrice } from '../../../lib/format';
import { TradingViewChart } from '../../common/TradingViewChart';
import { TIMEFRAMES, type Timeframe } from '../../../lib/timeframes';
import { Change, ErrorState, LiveBadge, SectionHeader, Segmented, SkeletonRows } from '../../ui';

/**
 * GST on purchase/sale of foreign currency (Rule 32(2)(b), CGST Rules) is charged on a
 * deemed taxable value that depends on the gross INR amount, at 18%.
 */
function gstOnForex(grossInr: number): { value: number; tax: number } {
  let value: number;
  if (grossInr <= 100000) value = Math.max(250, grossInr * 0.01);
  else if (grossInr <= 1000000) value = 1000 + (grossInr - 100000) * 0.005;
  else value = Math.min(60000, 5500 + (grossInr - 1000000) * 0.001);
  return { value, tax: value * 0.18 };
}

type Direction = 'TO_INR' | 'FROM_INR';

export const CurrencyConverterHub: React.FC = () => {
  const feed = useApi(() => api.fx(), [], 60000);
  const [code, setCode] = useState('USD');
  const [amount, setAmount] = useState(1000);
  const [direction, setDirection] = useState<Direction>('TO_INR');
  const [markupPct, setMarkupPct] = useState(1);
  const [fixedFee, setFixedFee] = useState(500);
  const [tf, setTf] = useState<Timeframe>('1Y');

  const items = useMemo(() => feed.data?.items ?? [], [feed.data]);
  const pair = items.find((p) => p.code === code) ?? items[0];
  const rate = pair?.price ?? 0;

  const calc = useMemo(() => {
    if (!rate) return null;
    const grossInr = direction === 'TO_INR' ? amount * rate : amount;
    const markup = (grossInr * markupPct) / 100;
    const gst = gstOnForex(grossInr);
    const fees = markup + gst.tax + fixedFee;
    const net = direction === 'TO_INR' ? grossInr - fees : (grossInr - fees) / rate;
    const effective = direction === 'TO_INR' ? net / amount : amount / Math.max(net, 1e-9);
    return { grossInr, markup, gst, fees, net, effective, costPct: (fees / grossInr) * 100 };
  }, [amount, direction, markupPct, fixedFee, rate]);

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6">
        <SectionHeader
          icon={<DollarSign className="w-5 h-5" />}
          title="Currency & FX"
          subtitle="Live rupee cross rates, a conversion cost calculator with GST slabs, and history charts"
          right={feed.data && <LiveBadge state={pair?.market_state} stale={feed.data.stale} updatedAt={feed.updatedAt} />}
        />
      </div>

      {feed.error && !feed.data && <ErrorState message={`FX rates unavailable: ${feed.error}`} onRetry={feed.reload} />}
      {!feed.data && !feed.error && <SkeletonRows rows={2} className="h-24" />}

      {pair && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {items.map((p) => (
              <button
                key={p.code}
                onClick={() => setCode(p.code)}
                className={`groww-card p-3 text-left transition-colors ${p.code === pair.code ? 'border-[var(--brand)]' : 'hover:border-[var(--border-strong)]'}`}
              >
                <div className="text-xs font-semibold">{p.flag} {p.code}/INR</div>
                <div className="font-mono font-bold tabular-nums">₹{formatNumber(p.price, p.price < 5 ? 4 : 2)}</div>
                <Change value={p.change_pct} text={p.change_pct_str} icon={false} className="text-[11px]" />
              </button>
            ))}
          </div>

          <div className="grid lg:grid-cols-5 gap-5">
            <div className="groww-card p-5 lg:col-span-2 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm flex items-center gap-1.5"><Receipt className="w-4 h-4 text-brand" /> Conversion cost calculator</h3>
                <button
                  onClick={() => setDirection(direction === 'TO_INR' ? 'FROM_INR' : 'TO_INR')}
                  className="btn-ghost text-xs flex items-center gap-1"
                  aria-label="Swap direction"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" /> Swap
                </button>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  You send ({direction === 'TO_INR' ? pair.code : 'INR'})
                </span>
                <input type="number" min={0} className="input w-full font-mono" value={amount} onChange={(e) => setAmount(Math.max(0, Number(e.target.value)))} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Bank / card markup %</span>
                  <input type="number" step={0.1} min={0} max={10} className="input w-full font-mono" value={markupPct} onChange={(e) => setMarkupPct(Math.max(0, Number(e.target.value)))} />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Fixed fee (₹)</span>
                  <input type="number" min={0} className="input w-full font-mono" value={fixedFee} onChange={(e) => setFixedFee(Math.max(0, Number(e.target.value)))} />
                </label>
              </div>
              {calc && amount > 0 && (
                <div className="card-inner p-4 space-y-2 text-xs font-mono">
                  <div className="flex justify-between"><span>Mid-market value</span><span>{formatPrice(calc.grossInr, 'INR')}</span></div>
                  <div className="flex justify-between text-down"><span>Markup ({markupPct}%)</span><span>−{formatPrice(calc.markup, 'INR')}</span></div>
                  <div className="flex justify-between text-down"><span>GST (18% of ₹{formatNumber(calc.gst.value, 0)})</span><span>−{formatPrice(calc.gst.tax, 'INR')}</span></div>
                  <div className="flex justify-between text-down"><span>Fixed fee</span><span>−{formatPrice(fixedFee, 'INR')}</span></div>
                  <div className="flex justify-between pt-2 border-t border-[var(--border-color)] text-sm font-bold">
                    <span>You receive</span>
                    <span>{direction === 'TO_INR' ? formatPrice(calc.net, 'INR') : `${formatNumber(calc.net, 2, 'en-US')} ${pair.code}`}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] font-sans">
                    Effective rate ₹{formatNumber(calc.effective, 4)} vs mid ₹{formatNumber(rate, 4)} · total cost {calc.costPct.toFixed(2)}%
                  </div>
                </div>
              )}
              <p className="text-[10px] text-[var(--text-muted)]">
                GST uses the deemed-value slabs for currency conversion (1% up to ₹1 lakh, min ₹250; ₹1,000 + 0.5% up to ₹10 lakh; ₹5,500 + 0.1% above), taxed at 18%. Banks may also deduct TCS on remittances.
              </p>
            </div>

            <div className="groww-card p-5 lg:col-span-3 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm">{pair.flag} {pair.name} · {pair.code}/INR</h3>
                  <div className="text-xl font-mono font-bold tabular-nums">₹{formatNumber(rate, 4)} <Change value={pair.change_pct} text={pair.change_pct_str} className="text-sm" /></div>
                </div>
                <Segmented options={TIMEFRAMES} value={tf} onChange={setTf} />
              </div>
              <TradingViewChart symbol={pair.yf_symbol} timeframe={tf} height={300} showIndicators={false} />
              <p className="text-[11px] text-[var(--text-secondary)]">
                A rising line means the rupee is weakening against the {pair.name.toLowerCase()}; that helps exporters (IT services, pharma) and raises costs for importers (oil marketing, electronics).
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
