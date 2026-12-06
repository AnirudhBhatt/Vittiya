import { logHistory } from '../../../lib/sync';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps
} from '@xyflow/react';
import { Calculator, Loader2, Network, Play, ShieldCheck, TrendingDown, TrendingUp, X } from 'lucide-react';
import { api, type SimNode, type Simulation } from '../../../services/api';
import { useApi } from '../../../hooks/useApi';
import { ErrorState, Modal, SectionHeader } from '../../ui';

interface Props {
  initialQuery?: string;
  onSelectStock: (symbol: string) => void;
}

const PRESETS = [
  'Red Sea escalation pushes crude oil to $110',
  'RBI cuts repo rate by 50 bps',
  'Weak monsoon and drought hit kharif crops',
  'US Fed hikes rates, strong dollar',
  'US tariffs on Indian exports escalate trade war',
  'Taiwan semiconductor disruption',
  'Union budget boosts infrastructure capex',
  'China stimulus lifts steel and copper demand'
];

const TYPE_STYLE: Record<string, string> = {
  event: 'border-amber-500/50 bg-amber-500/10',
  policy: 'border-sky-500/50 bg-sky-500/10',
  commodity: 'border-yellow-500/50 bg-yellow-500/10',
  opportunity: 'border-[var(--up)] bg-[color-mix(in_srgb,var(--up)_12%,transparent)]',
  risk: 'border-[var(--down)] bg-[color-mix(in_srgb,var(--down)_12%,transparent)]',
  industry: 'border-indigo-500/50 bg-indigo-500/10'
};

type FlowData = SimNode & Record<string, unknown>;

const CausalNode = ({ data }: NodeProps<Node<FlowData>>) => (
  <div className={`px-3.5 py-2.5 rounded-2xl border w-[220px] bg-[var(--card-bg)] shadow-lg ${TYPE_STYLE[data.type] ?? TYPE_STYLE.industry}`}>
    <Handle type="target" position={Position.Left} className="!bg-[var(--brand)] !w-2 !h-2" />
    <div className="flex items-center justify-between text-[9px] uppercase font-bold tracking-wider text-[var(--text-secondary)]">
      <span>{data.type}</span>
      <span className="flex items-center gap-0.5"><ShieldCheck className="w-3 h-3" />{data.confidence}%</span>
    </div>
    <div className="text-xs font-semibold leading-snug mt-1 text-[var(--text-primary)]">{data.label}</div>
    <div className="flex items-center justify-between text-[11px] mt-1.5 pt-1.5 border-t border-[var(--border-color)]">
      <span className="text-[var(--text-muted)] truncate max-w-[130px]" title={data.description}>{data.description}</span>
      <span className={`font-bold flex items-center ${data.impact > 0 ? 'text-up' : 'text-down'}`}>
        {data.impact > 0 ? <TrendingUp className="w-3 h-3 mr-0.5" /> : <TrendingDown className="w-3 h-3 mr-0.5" />}
        {data.impact > 0 ? '+' : ''}{data.impact.toFixed(2)}
      </span>
    </div>
    <Handle type="source" position={Position.Right} className="!bg-[var(--brand)] !w-2 !h-2" />
  </div>
);

const nodeTypes = { causal: CausalNode };

const ScoreCard: React.FC<{ label: string; value: number; tone: string; onClick: () => void }> = ({ label, value, tone, onClick }) => (
  <button onClick={onClick} className="card-inner p-3 text-left hover:border-[var(--brand)] transition-colors group">
    <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold flex items-center justify-between">
      {label} <Calculator className="w-3 h-3 opacity-0 group-hover:opacity-100" />
    </div>
    <div className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
    <div className="h-1 rounded-full bg-[var(--border-color)] mt-1.5 overflow-hidden">
      <div className={`h-full ${tone === 'text-down' ? 'bg-[var(--down)]' : tone === 'text-up' ? 'bg-[var(--up)]' : 'bg-[var(--brand)]'}`} style={{ width: `${value}%` }} />
    </div>
  </button>
);

export const CausalGraphFlow: React.FC<Props> = ({ initialQuery, onSelectStock }) => {
  const [query, setQuery] = useState(initialQuery || PRESETS[0]);
  const [sim, setSim] = useState<Simulation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SimNode | null>(null);
  const [showFormula, setShowFormula] = useState(false);
  const live = useApi(() => api.liveScenarios(), []);

  const run = async (q: string, record = true) => {
    setQuery(q);
    setLoading(true);
    setError(null);
    setSelected(null);
    try {
      const res = await api.simulate(q);
      setSim(res);
      if (record && res.matched && res.scores) {
        logHistory('simulation', q, { ...res.scores, winners: res.winners?.slice(0, 3).map((w) => w.label), losers: res.losers?.slice(0, 3).map((l) => l.label) });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    run(initialQuery || PRESETS[0], Boolean(initialQuery));
  }, [initialQuery]);

  const nodes: Node<FlowData>[] = useMemo(
    () =>
      (sim?.nodes ?? []).map((n) => ({
        id: n.id,
        type: 'causal',
        position: { x: n.x, y: n.y },
        data: n as FlowData
      })),
    [sim]
  );

  const edges: Edge[] = useMemo(
    () =>
      (sim?.edges ?? []).map((e) => {
        const color = e.weight >= 0 ? 'var(--up)' : 'var(--down)';
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label,
          animated: Math.abs(e.weight) > 0.3,
          style: { stroke: color, strokeWidth: 1 + Math.min(3, Math.abs(e.weight) * 3) },
          labelStyle: { fill: 'var(--text-secondary)', fontSize: 10 },
          labelBgStyle: { fill: 'var(--card-bg)' },
          markerEnd: { type: MarkerType.ArrowClosed, color }
        };
      }),
    [sim]
  );

  const s = sim?.scores;

  return (
    <div className="space-y-5 fade-up">
      <div className="groww-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          icon={<Network className="w-5 h-5" />}
          title="Causal DAG Visualizer"
          subtitle="Describe a macro event; the engine propagates the shock through a weighted graph of 50+ drivers and listed sectors, anchored to live prices."
        />
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) run(query.trim());
          }}
        >
          <input className="input flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. 'crude oil spikes to $110', 'RBI cuts repo 25 bps'" maxLength={300} />
          <button className="groww-btn-primary flex items-center justify-center gap-1.5" disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Simulate
          </button>
        </form>
        <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
          {PRESETS.map((p) => (
            <button key={p} onClick={() => run(p)} className="chip py-1 px-2.5 hover:text-[var(--text-primary)] hover:border-[var(--brand)]">{p}</button>
          ))}
        </div>
        {live.data && live.data.scenarios.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)]">From today’s headlines</div>
            <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
              {live.data.scenarios.map((sc) => (
                <button key={sc.headline} onClick={() => run(sc.headline)} className="chip shrink-0 py-1 px-2.5 w-[240px] sm:w-[300px] hover:text-[var(--text-primary)] hover:border-[var(--brand)]" title={sc.headline}>
                  <span className="truncate">{sc.headline}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {error && <ErrorState message={`Simulation failed: ${error}`} onRetry={() => run(query)} />}
      {sim && !sim.matched && (
        <div className="groww-card p-5 text-sm space-y-2">
          <p>{sim.message}</p>
          <div className="flex flex-wrap gap-1.5">
            {sim.drivers?.slice(0, 20).map((d) => <span key={d.id} className="chip">{d.label}</span>)}
          </div>
        </div>
      )}

      {sim?.matched && s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <ScoreCard label="Impact" value={s.impact} tone="text-brand" onClick={() => setShowFormula(true)} />
            <ScoreCard label="Risk" value={s.risk} tone="text-down" onClick={() => setShowFormula(true)} />
            <ScoreCard label="Opportunity" value={s.opportunity} tone="text-up" onClick={() => setShowFormula(true)} />
            <ScoreCard label="Confidence" value={Math.round(s.confidence * 100)} tone="" onClick={() => setShowFormula(true)} />
          </div>
          <p className="text-sm text-[var(--text-secondary)]">{sim.summary}</p>

          <div className="grid xl:grid-cols-4 gap-5">
            <div className="xl:col-span-3 groww-card overflow-hidden h-[560px] relative">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                fitView
                fitViewOptions={{ padding: 0.15 }}
                onNodeClick={(_, n) => setSelected(n.data as SimNode)}
                proOptions={{ hideAttribution: true }}
                minZoom={0.2}
              >
                <Background color="var(--border-color)" gap={22} />
                <Controls showInteractive={false} />
              </ReactFlow>
              {selected && (
                <div className="absolute top-3 right-3 w-72 groww-card p-4 space-y-2 fade-up z-10">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-semibold text-sm">{selected.label}</h4>
                    <button onClick={() => setSelected(null)} aria-label="Close"><X className="w-4 h-4" /></button>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">{selected.description}</p>
                  <p className="text-xs">Propagated impact <b className={selected.impact > 0 ? 'text-up' : 'text-down'}>{selected.impact > 0 ? '+' : ''}{selected.impact.toFixed(3)}</b> · confidence {selected.confidence}%</p>
                  {selected.stocks.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selected.stocks.map((st) => (
                        <button key={st} onClick={() => onSelectStock(st)} className="chip hover:text-brand hover:border-[var(--brand)]">{st}</button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-4">
              {(['winners', 'losers'] as const).map((k) => (
                <div key={k} className="groww-card p-4 space-y-2">
                  <h4 className={`text-sm font-bold ${k === 'winners' ? 'text-up' : 'text-down'}`}>{k === 'winners' ? 'Likely beneficiaries' : 'Most exposed'}</h4>
                  {(sim[k] ?? []).length === 0 && <p className="text-xs text-[var(--text-secondary)]">None in this scenario.</p>}
                  {(sim[k] ?? []).map((sec) => (
                    <div key={sec.id} className="card-inner p-2.5 space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span>{sec.label.split(' (')[0]}</span>
                        <span className={sec.impact > 0 ? 'text-up' : 'text-down'}>{sec.impact > 0 ? '+' : ''}{sec.impact.toFixed(2)}</span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">{sec.drivers[0]?.why} · ~{sec.lag_days}d lag · {sec.hops} hop{sec.hops > 1 ? 's' : ''}</div>
                      <div className="flex flex-wrap gap-1">
                        {sec.stocks.slice(0, 4).map((st) => (
                          <button key={st} onClick={() => onSelectStock(st)} className="chip text-[9px] hover:text-brand">{st}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <Modal open={showFormula} onClose={() => setShowFormula(false)} title="How the scores are computed">
        <div className="space-y-2 text-xs">
          {sim?.formula &&
            Object.entries(sim.formula).map(([k, v]) => (
              <div key={k} className="card-inner p-3">
                <div className="font-bold capitalize">{k}</div>
                <code className="text-[11px]">{v}</code>
              </div>
            ))}
          <p className="text-[var(--text-secondary)]">
            Edge elasticities encode the sign and relative strength of each economic link (e.g. crude → aviation −0.7 because fuel is ~40% of airline
            costs). Scores are scenario-relative indicators, not price forecasts.
          </p>
        </div>
      </Modal>
    </div>
  );
};
