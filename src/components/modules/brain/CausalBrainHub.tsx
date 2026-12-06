import React from 'react';
import { Brain, ExternalLink, Network } from 'lucide-react';
import { api, type SimSector } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { clockTime, timeAgo } from '../../../lib/format';
import { EmptyState, ErrorState, SectionHeader, SkeletonRows } from '../../ui';

interface Props {
  onSimulate: (headline: string) => void;
  onSelectStock: (symbol: string) => void;
}

/** Horizon guidance from propagation lag: fast channels are trading effects, slow ones are structural. */
function horizon(sec: SimSector): { label: string; tone: string } {
  if (sec.lag_days <= 10) return { label: sec.impact > 0 ? 'Short-term tailwind' : 'Short-term headwind', tone: sec.impact > 0 ? 'text-up' : 'text-down' };
  if (sec.lag_days <= 45) return { label: 'Medium-term (1–6 weeks)', tone: '' };
  return { label: sec.impact > 0 ? 'Structural tailwind' : 'Structural headwind', tone: sec.impact > 0 ? 'text-up' : 'text-down' };
}

export const CausalBrainHub: React.FC<Props> = ({ onSimulate, onSelectStock }) => {
  const live = useApi(() => api.liveScenarios(), [], 300000);

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6">
        <SectionHeader
          icon={<Brain className="w-5 h-5" />}
          title="AI Causal Brain"
          subtitle={
            <>
              Today’s macro-moving headlines, each run through the causal engine to show who benefits, who is exposed and over what horizon
              {live.updatedAt ? ` · updated ${clockTime(live.updatedAt)}` : ''}
            </>
          }
        />
      </div>

      {live.error && !live.data && <ErrorState message={`Causal feed unavailable: ${live.error}`} onRetry={live.reload} />}
      {!live.data && !live.error && <SkeletonRows rows={3} className="h-48" />}
      {live.data && live.data.scenarios.length === 0 && (
        <EmptyState title="No macro-moving headlines right now" hint="Try the Causal DAG to simulate any scenario yourself." />
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {live.data?.scenarios.map((sc) => {
          const sim = sc.simulation;
          return (
            <article key={sc.headline} className="groww-card p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>{sc.source} · {timeAgo(sc.published)}</span>
                  <a href={sc.link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:text-brand">
                    Source <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <h3 className="font-semibold leading-snug">{sc.headline}</h3>
                <div className="flex flex-wrap gap-1.5">
                  {sim.shocks?.map((s) => (
                    <span key={s.node} className="chip">
                      Trigger: {s.label} {s.direction > 0 ? '↑' : '↓'}
                    </span>
                  ))}
                </div>
              </div>

              {sim.scores && (
                <div className="grid grid-cols-4 gap-2 text-center">
                  {[
                    ['Impact', sim.scores.impact, 'text-brand'],
                    ['Risk', sim.scores.risk, 'text-down'],
                    ['Opportunity', sim.scores.opportunity, 'text-up'],
                    ['Confidence', Math.round(sim.scores.confidence * 100), '']
                  ].map(([l, v, t]) => (
                    <div key={l as string} className="card-inner p-2">
                      <div className="text-[9px] uppercase text-[var(--text-muted)] font-semibold">{l}</div>
                      <div className={`text-lg font-bold tabular-nums ${t}`}>{v}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                {(['winners', 'losers'] as const).map((k) => (
                  <div key={k} className="space-y-1.5">
                    <div className={`text-[11px] font-bold uppercase tracking-wider ${k === 'winners' ? 'text-up' : 'text-down'}`}>
                      {k === 'winners' ? 'Beneficiaries' : 'Exposed'}
                    </div>
                    {(sim[k] ?? []).slice(0, 3).map((sec) => {
                      const h = horizon(sec);
                      return (
                        <div key={sec.id} className="card-inner p-2.5 space-y-1">
                          <div className="text-xs font-semibold">{sec.label.split(' (')[0]}</div>
                          <div className={`text-[10px] font-semibold ${h.tone}`}>{h.label} · ~{sec.lag_days}d</div>
                          <div className="flex flex-wrap gap-1">
                            {sec.stocks.slice(0, 3).map((st) => (
                              <button key={st} onClick={() => onSelectStock(st)} className="chip text-[9px] hover:text-brand">{st}</button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {(sim[k] ?? []).length === 0 && <p className="text-[11px] text-[var(--text-muted)]">None</p>}
                  </div>
                ))}
              </div>

              <button onClick={() => onSimulate(sc.headline)} className="btn-ghost text-xs w-full flex items-center justify-center gap-1.5">
                <Network className="w-3.5 h-3.5" /> Open full graph in Causal DAG
              </button>
            </article>
          );
        })}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        Educational scenario analysis. Horizons come from the lag on each causal link (≤10 days: short-term; &gt;45 days: structural). Not investment advice.
      </p>
    </div>
  );
};
