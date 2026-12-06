import React from 'react';
import { ArrowRightLeft, ExternalLink, Globe, MapPin, Network } from 'lucide-react';
import type { NewsArticle } from '../../../services/api';
import { timeAgo } from '../../../lib/format';

export const SentimentChip: React.FC<{ score: number; label: string }> = ({ score, label }) => (
  <span className={`chip ${score > 10 ? 'text-up' : score < -10 ? 'text-down' : ''}`}>
    {label} {score > 0 ? `+${score}` : score}
  </span>
);

export const ScopeChip: React.FC<{ scope: NewsArticle['scope'] }> = ({ scope }) => {
  const Icon = scope === 'Global' ? Globe : scope === 'Glocal' ? ArrowRightLeft : MapPin;
  return (
    <span className="chip">
      <Icon className="w-3 h-3" />
      {scope === 'Glocal' ? 'India + Global' : scope}
    </span>
  );
};

interface Props {
  item: NewsArticle;
  compact?: boolean;
  onSelectStock?: (symbol: string) => void;
  onSimulate?: (headline: string) => void;
}

export const NewsCard: React.FC<Props> = ({ item, compact, onSelectStock, onSimulate }) => {
  const hasChain = item.firstOrder || item.secondOrder || item.thirdOrder;
  return (
    <article className={`card-inner ${compact ? 'p-3' : 'p-4'} space-y-2.5 hover:border-[var(--border-strong)] transition-colors fade-up`}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
        <span className="font-semibold truncate">{item.source}</span>
        <span className="shrink-0">{timeAgo(item.published)}</span>
      </div>
      <a href={item.link} target="_blank" rel="noopener noreferrer" className="group block">
        <h4 className={`font-semibold leading-snug group-hover:text-brand transition-colors ${compact ? 'text-[13px]' : 'text-sm'}`}>
          {item.title}
          <ExternalLink className="inline w-3 h-3 ml-1 opacity-0 group-hover:opacity-70 transition-opacity" />
        </h4>
      </a>
      {!compact && item.summary && <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{item.summary}</p>}

      <div className="flex flex-wrap items-center gap-1.5">
        <SentimentChip score={item.sentimentScore} label={item.sentimentLabel} />
        {!compact && <ScopeChip scope={item.scope} />}
        <span className="chip">{item.category}</span>
        {item.impactSeverity === 'HIGH' && <span className="chip text-down">High impact</span>}
      </div>

      {hasChain && (
        <div className="space-y-1 text-[11px] bg-[var(--card-bg)] p-2.5 rounded-xl border border-[var(--border-color)]">
          {item.firstOrder && (
            <div className="flex gap-1.5"><span className="font-bold text-[var(--warn)] shrink-0 w-14">1st order</span><span className="text-[var(--text-secondary)]">{item.firstOrder}</span></div>
          )}
          {item.secondOrder && (
            <div className="flex gap-1.5"><span className="font-bold text-indigo-400 shrink-0 w-14">2nd order</span><span className="text-[var(--text-secondary)]">{item.secondOrder}</span></div>
          )}
          {item.thirdOrder && (
            <div className="flex gap-1.5"><span className="font-bold text-brand shrink-0 w-14">3rd order</span><span className="text-[var(--text-secondary)]">{item.thirdOrder}</span></div>
          )}
        </div>
      )}

      {!compact && (item.relatedStocks.length > 0 || onSimulate) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {item.relatedStocks.slice(0, 5).map((s) => (
            <button key={s} onClick={() => onSelectStock?.(s)} className="chip hover:text-brand hover:border-[var(--brand)]">
              {s}
            </button>
          ))}
          {onSimulate && hasChain && (
            <button onClick={() => onSimulate(item.title)} className="ml-auto text-[11px] font-semibold text-brand flex items-center gap-1 hover:underline">
              <Network className="w-3.5 h-3.5" /> Simulate in Causal DAG
            </button>
          )}
        </div>
      )}
    </article>
  );
};
