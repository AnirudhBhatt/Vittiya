"""Causal macro graph and shock propagation engine.

The graph is a weighted DAG of macro drivers -> intermediate channels ->
listed-sector outcomes. A scenario is a set of shocks on driver nodes; the
shock is pushed through the graph in topological order (Kahn's algorithm),
each edge multiplying by its elasticity and a per-hop damping factor.

Scores are derived from the propagated sector impacts rather than stored:
  impact      = 100 * tanh(sum |sector impact| / 3)
  risk        = 100 * tanh(sum of negative sector impacts / 3)
  opportunity = 100 * tanh(sum of positive sector impacts / 3)
  confidence  = mean over reached sectors of 0.92^hops, nudged by whether
                live prices are already moving in the shocked direction.
"""

from __future__ import annotations

import math
import re
from collections import defaultdict, deque
from typing import Any, Dict, List, Optional, Tuple

# id: (label, kind, live Yahoo symbol or None, unit)
NODES: Dict[str, Tuple[str, str, Optional[str], str]] = {
    # Drivers
    "geo_mideast": ("Middle East / Red Sea Tension", "event", None, ""),
    "trade_war": ("US Tariffs & Trade War", "event", None, ""),
    "taiwan_chip": ("Taiwan Semiconductor Disruption", "event", None, ""),
    "monsoon": ("Monsoon Rainfall", "event", None, ""),
    "fed_rate": ("US Fed Policy Rate", "policy", "^TNX", "% (US10Y)"),
    "rbi_repo": ("RBI Repo Rate", "policy", None, ""),
    "govt_capex": ("Union Govt Capex", "policy", None, ""),
    "china_demand": ("China Industrial Demand", "event", "000001.SS", "pts"),
    "ai_capex": ("Global AI / Cloud Capex", "event", "^IXIC", "pts"),
    # Market channels
    "crude": ("Brent Crude Oil", "commodity", "BZ=F", "$/bbl"),
    "natgas": ("Natural Gas", "commodity", "NG=F", "$/MMBtu"),
    "freight": ("Container Freight Rates", "commodity", None, ""),
    "gold": ("Gold", "commodity", "GC=F", "$/oz"),
    "steel": ("Steel & Iron Ore Prices", "commodity", None, ""),
    "copper": ("Copper", "commodity", "HG=F", "$/lb"),
    "chips": ("Chip Supply / Lead Times", "commodity", None, ""),
    "dxy": ("US Dollar Index", "commodity", "DX-Y.NYB", "pts"),
    "usdinr": ("USD/INR", "risk", "INR=X", "₹"),
    "fii": ("FPI Equity Flows into India", "event", None, ""),
    "cpi": ("India CPI Inflation", "policy", None, ""),
    "food_prices": ("Food Prices", "commodity", "ZW=F", "USc/bu wheat"),
    "rural_income": ("Rural Income", "event", None, ""),
    "bond_yield": ("India 10Y G-Sec Yield", "policy", None, ""),
    "credit_growth": ("Bank Credit Growth", "event", None, ""),
    "fiscal_deficit": ("Fiscal Deficit / Subsidy Bill", "policy", None, ""),
    # Listed sectors (outcomes)
    "s_omc": ("Oil Marketing Cos (BPCL, IOC, HPCL)", "industry", None, ""),
    "s_upstream": ("Upstream Oil & Gas (ONGC, Oil India)", "industry", None, ""),
    "s_aviation": ("Aviation (IndiGo)", "industry", None, ""),
    "s_paints": ("Paints & Chemicals (Asian Paints, Berger)", "industry", None, ""),
    "s_tyres": ("Tyres (MRF, Apollo)", "industry", None, ""),
    "s_auto": ("Automobiles (Maruti, M&M, Tata Motors)", "industry", None, ""),
    "s_it": ("IT Services (TCS, Infosys, HCL)", "industry", None, ""),
    "s_pharma": ("Pharma Exporters (Sun, Dr Reddy's, Cipla)", "industry", None, ""),
    "s_banks": ("Banks (HDFC Bank, ICICI, SBI)", "industry", None, ""),
    "s_nbfc": ("NBFCs (Bajaj Finance, Shriram)", "industry", None, ""),
    "s_goldloan": ("Gold Loan NBFCs (Muthoot, Manappuram)", "industry", None, ""),
    "s_jewellery": ("Jewellery Retail (Titan, Kalyan)", "industry", None, ""),
    "s_fmcg": ("FMCG (HUL, Dabur, ITC)", "industry", None, ""),
    "s_fertilizer": ("Fertilizers (Chambal, Coromandel)", "industry", None, ""),
    "s_agri": ("Agri Inputs & Tractors (M&M, Escorts)", "industry", None, ""),
    "s_metals": ("Metals (Tata Steel, JSW, Hindalco)", "industry", None, ""),
    "s_cement": ("Cement (UltraTech, Ambuja)", "industry", None, ""),
    "s_capgoods": ("Capital Goods & Infra (L&T, BEL)", "industry", None, ""),
    "s_realty": ("Real Estate (DLF, Godrej Prop)", "industry", None, ""),
    "s_electronics": ("Electronics Mfg & Durables (Dixon, Voltas)", "industry", None, ""),
    "s_logistics": ("Shipping & Logistics", "industry", None, ""),
    "s_textiles": ("Textile Exporters", "industry", None, ""),
    "s_cgd": ("City Gas Distribution (IGL, MGL)", "industry", None, ""),
    "s_power": ("Power Utilities (NTPC, Power Grid)", "industry", None, ""),
    "s_defence": ("Defence (HAL, BEL)", "industry", None, ""),
    "s_osat": ("Semiconductor / OSAT Plays", "opportunity", None, ""),
}

SECTOR_STOCKS: Dict[str, List[str]] = {
    "s_omc": ["BPCL", "IOC", "HINDPETRO"], "s_upstream": ["ONGC", "OIL"], "s_aviation": ["INDIGO"],
    "s_paints": ["ASIANPAINT", "BERGEPAINT", "PIDILITIND"], "s_tyres": ["MRF", "APOLLOTYRE"],
    "s_auto": ["MARUTI", "M&M", "TMPV", "BAJAJ-AUTO"], "s_it": ["TCS", "INFY", "HCLTECH", "WIPRO"],
    "s_pharma": ["SUNPHARMA", "DRREDDY", "CIPLA"], "s_banks": ["HDFCBANK", "ICICIBANK", "SBIN"],
    "s_nbfc": ["BAJFINANCE", "SHRIRAMFIN"], "s_goldloan": ["MUTHOOTFIN", "MANAPPURAM"],
    "s_jewellery": ["TITAN", "KALYANKJIL"], "s_fmcg": ["HINDUNILVR", "DABUR", "ITC"],
    "s_fertilizer": ["CHAMBLFERT", "COROMANDEL"], "s_agri": ["M&M", "ESCORTS"],
    "s_metals": ["TATASTEEL", "JSWSTEEL", "HINDALCO"], "s_cement": ["ULTRACEMCO", "AMBUJACEM"],
    "s_capgoods": ["LT", "BEL", "SIEMENS"], "s_realty": ["DLF", "GODREJPROP"],
    "s_electronics": ["DIXON", "VOLTAS"], "s_logistics": ["ADANIPORTS", "CONCOR"],
    "s_textiles": ["KPRMILL", "TRIDENT"], "s_cgd": ["IGL", "MGL"], "s_power": ["NTPC", "POWERGRID"],
    "s_defence": ["HAL", "BEL"], "s_osat": ["CGPOWER", "KAYNES"],
}

# (source, target, elasticity, lag_days, rationale)
EDGES: List[Tuple[str, str, float, int, str]] = [
    ("geo_mideast", "crude", 0.8, 1, "Supply-risk premium on crude"),
    ("geo_mideast", "freight", 0.7, 3, "Red Sea diversions add voyage days"),
    ("geo_mideast", "gold", 0.4, 1, "Safe-haven buying"),
    ("geo_mideast", "s_defence", 0.3, 30, "Defence spending expectations"),
    ("trade_war", "dxy", 0.3, 2, "Risk-off bid for the dollar"),
    ("trade_war", "china_demand", -0.5, 30, "Export orders fall"),
    ("trade_war", "s_textiles", 0.25, 60, "Supply-chain diversion to India (China+1)"),
    ("trade_war", "s_electronics", 0.25, 60, "Assembly shifts to India"),
    ("trade_war", "s_pharma", -0.3, 30, "US tariff exposure"),
    ("trade_war", "s_it", -0.2, 60, "US client budget caution"),
    ("taiwan_chip", "chips", -0.9, 7, "Foundry output disrupted"),
    ("taiwan_chip", "s_osat", 0.5, 90, "Domestic packaging substitution"),
    ("monsoon", "food_prices", -0.6, 45, "Better harvest lowers food prices"),
    ("monsoon", "rural_income", 0.7, 60, "Farm output drives rural cash flow"),
    ("fed_rate", "dxy", 0.6, 1, "Rate differential supports USD"),
    ("fed_rate", "fii", -0.5, 5, "EM carry trade unwinds"),
    ("fed_rate", "gold", -0.4, 2, "Higher real yields weigh on gold"),
    ("rbi_repo", "bond_yield", 0.8, 5, "Policy rate anchors G-sec curve"),
    ("rbi_repo", "credit_growth", -0.5, 60, "Costlier loans slow credit"),
    ("rbi_repo", "s_realty", -0.5, 30, "Home-loan EMIs move with repo"),
    ("rbi_repo", "s_auto", -0.25, 30, "Vehicle finance costs"),
    ("rbi_repo", "s_nbfc", -0.45, 15, "Borrowing cost for NBFCs"),
    ("govt_capex", "s_capgoods", 0.7, 60, "Order inflow from public projects"),
    ("govt_capex", "s_cement", 0.5, 60, "Infrastructure demand"),
    ("govt_capex", "steel", 0.35, 45, "Construction steel demand"),
    ("govt_capex", "fiscal_deficit", 0.4, 90, "Higher spending widens deficit"),
    ("china_demand", "steel", 0.6, 15, "China sets global steel and ore prices"),
    ("china_demand", "copper", 0.6, 10, "Largest copper consumer"),
    ("ai_capex", "s_it", 0.4, 90, "Cloud & AI services demand"),
    ("ai_capex", "copper", 0.2, 60, "Data-centre power build-out"),
    ("ai_capex", "s_power", 0.2, 120, "Data-centre power demand"),
    ("crude", "usdinr", 0.35, 5, "India imports ~85% of crude; import bill widens"),
    ("crude", "cpi", 0.3, 30, "Fuel and transport pass-through"),
    ("crude", "fiscal_deficit", 0.25, 60, "Fuel / fertiliser subsidies"),
    ("crude", "s_omc", -0.6, 7, "Marketing margins squeezed when retail prices lag"),
    ("crude", "s_upstream", 0.6, 3, "Higher realisations"),
    ("crude", "s_aviation", -0.7, 7, "ATF is ~40% of airline costs"),
    ("crude", "s_paints", -0.5, 30, "Crude-linked raw materials"),
    ("crude", "s_tyres", -0.45, 30, "Synthetic rubber & carbon black"),
    ("crude", "s_logistics", -0.2, 15, "Bunker fuel costs"),
    ("natgas", "s_fertilizer", -0.5, 30, "Gas is the key urea feedstock"),
    ("natgas", "s_cgd", -0.55, 15, "Input gas cost for CGD"),
    ("natgas", "s_power", -0.15, 30, "Gas-based generation costs"),
    ("freight", "s_logistics", 0.3, 7, "Higher shipping rates for carriers"),
    ("freight", "s_textiles", -0.35, 20, "Export freight cost"),
    ("freight", "cpi", 0.1, 45, "Imported goods inflation"),
    ("gold", "s_goldloan", 0.5, 7, "Higher collateral value, AUM growth"),
    ("gold", "s_jewellery", -0.3, 15, "Demand elasticity to gold price"),
    ("steel", "s_metals", 0.7, 7, "Realisations rise"),
    ("steel", "s_auto", -0.3, 45, "Body-in-white cost"),
    ("steel", "s_capgoods", -0.2, 60, "Project input costs"),
    ("copper", "s_metals", 0.35, 7, "Hindalco / Vedanta realisations"),
    ("copper", "s_electronics", -0.3, 30, "Wiring and compressor costs"),
    ("chips", "s_auto", 0.5, 30, "Chip availability gates vehicle output"),
    ("chips", "s_electronics", 0.5, 30, "Component availability"),
    ("dxy", "usdinr", 0.6, 2, "Broad dollar strength"),
    ("dxy", "fii", -0.35, 7, "EM outflows on a strong dollar"),
    ("dxy", "gold", -0.3, 2, "Dollar-denominated gold"),
    ("usdinr", "s_it", 0.45, 30, "Rupee depreciation lifts INR revenue"),
    ("usdinr", "s_pharma", 0.35, 30, "Export realisations"),
    ("usdinr", "s_textiles", 0.3, 30, "Export competitiveness"),
    ("usdinr", "s_electronics", -0.25, 30, "Imported components"),
    ("usdinr", "cpi", 0.15, 45, "Imported inflation"),
    ("fii", "s_banks", 0.4, 3, "Banks are the largest FPI holding"),
    ("fii", "s_realty", 0.15, 7, "Risk appetite"),
    ("cpi", "rbi_repo", 0.0, 0, ""),  # placeholder, removed below (keeps DAG)
    ("cpi", "bond_yield", 0.4, 30, "Inflation expectations"),
    ("cpi", "s_fmcg", -0.25, 30, "Volume pressure from higher prices"),
    ("food_prices", "cpi", 0.6, 15, "Food is ~46% of CPI basket"),
    ("food_prices", "s_fmcg", -0.2, 30, "Agri input costs"),
    ("rural_income", "s_fmcg", 0.45, 45, "Rural volume recovery"),
    ("rural_income", "s_agri", 0.6, 30, "Tractor & two-wheeler demand"),
    ("rural_income", "s_fertilizer", 0.3, 30, "Higher application rates"),
    ("rural_income", "s_auto", 0.25, 45, "Entry-level vehicle demand"),
    ("bond_yield", "s_banks", -0.25, 15, "Treasury MTM losses"),
    ("bond_yield", "s_nbfc", -0.35, 15, "Wholesale funding costs"),
    ("bond_yield", "s_realty", -0.25, 30, "Discount rates"),
    ("credit_growth", "s_banks", 0.5, 30, "Loan book growth"),
    ("credit_growth", "s_nbfc", 0.4, 30, "Disbursement growth"),
    ("fiscal_deficit", "bond_yield", 0.35, 60, "Higher borrowing programme"),
]
EDGES = [e for e in EDGES if e[2] != 0.0]

HOP_DAMPING = 0.85


def _adjacency():
    adj: Dict[str, List[Tuple[str, float, int, str]]] = defaultdict(list)
    indeg: Dict[str, int] = {n: 0 for n in NODES}
    for s, t, w, lag, why in EDGES:
        adj[s].append((t, w, lag, why))
        indeg[t] += 1
    return adj, indeg


def topo_order() -> List[str]:
    adj, indeg = _adjacency()
    q = deque([n for n, d in indeg.items() if d == 0])
    order = []
    while q:
        n = q.popleft()
        order.append(n)
        for t, *_ in adj[n]:
            indeg[t] -= 1
            if indeg[t] == 0:
                q.append(t)
    if len(order) != len(NODES):
        raise RuntimeError("Causal graph contains a cycle")
    return order


ORDER = topo_order()

# ---------------------------------------------------------------------------
# Natural-language trigger parsing
# ---------------------------------------------------------------------------
TRIGGER_RULES: List[Tuple[str, str, float]] = [
    # (regex, node, default direction)
    (r"red sea|houthi|middle east|iran|israel|strait of hormuz|gaza|opec cut|opec\+? cut", "geo_mideast", 1),
    (r"tariff|trade war|trade deal|protectionis|duty hike", "trade_war", 1),
    (r"taiwan|semiconductor|chip shortage|foundry|tsmc", "taiwan_chip", 1),
    (r"monsoon|rainfall|el ni[nñ]o|drought|heatwave", "monsoon", -1),
    (r"\bfed\b|federal reserve|fomc|us rate|powell|treasury yield", "fed_rate", 1),
    (r"\brepo\b|\bmpc\b|\brbi\b.{0,30}\b(rates?|policy)\b|monetary policy", "rbi_repo", -1),
    (r"union budget|budget (allocation|outlay)|government capex|public capex|infrastructure spend|government spending|fiscal stimulus", "govt_capex", 1),
    (r"china(?:'s)? (?:economy|demand|stimulus|exports?|imports?|gdp|factory|pmi|property|growth)|beijing stimulus|chinese demand|\bstimulus\b", "china_demand", 1),
    (r"\bai\b|artificial intelligence|data cent|cloud capex|nvidia", "ai_capex", 1),
    (r"crude|oil price|brent|\bwti\b|petrol|diesel", "crude", 1),
    (r"natural gas|\blng\b|gas price", "natgas", 1),
    (r"freight|shipping rate|container", "freight", 1),
    (r"\bgold\b", "gold", 1),
    (r"steel|iron ore", "steel", 1),
    (r"copper", "copper", 1),
    (r"dollar index|\bdxy\b|strong dollar", "dxy", 1),
    (r"rupee|usd/?inr|inr\b", "usdinr", 1),
    (r"\bfii|\bfpi|foreign investor|foreign outflow|foreign inflow", "fii", -1),
    (r"inflation|\bcpi\b", "cpi", 1),
    (r"food price|onion|tomato|wheat|rice price|vegetable", "food_prices", 1),
]

UP_WORDS = r"spike|surge|jump|rise|rising|rally|soar|hike|higher|up\b|increase|climb|escalat|strong|boost|expand|cut supply|ban"
DOWN_WORDS = r"fall|drop|plunge|slump|decline|lower|down\b|cut|ease|eases|weak|crash|slide|reduce|deficit|shortfall|cool"


def _direction(text: str, default: float) -> float:
    up = len(re.findall(UP_WORDS, text))
    down = len(re.findall(DOWN_WORDS, text))
    if up == down:
        return default
    return 1.0 if up > down else -1.0


def _magnitude(text: str) -> float:
    m = re.search(r"(\d+(?:\.\d+)?)\s*(%|percent|bps|basis points)", text)
    if m:
        val = float(m.group(1))
        if m.group(2) in ("bps", "basis points"):
            return max(0.4, min(2.0, val / 50))
        return max(0.3, min(2.0, val / 10))
    if re.search(r"crash|plunge|war|blockade|collapse|soar|spike", text):
        return 1.5
    return 1.0


def parse_triggers(text: str) -> List[Dict[str, Any]]:
    t = text.lower()
    found: Dict[str, Dict[str, Any]] = {}
    for pattern, node, default in TRIGGER_RULES:
        m = re.search(pattern, t)
        if not m:
            continue
        # look at the words around the match for direction
        window = t[max(0, m.start() - 40): m.end() + 60]
        # policy decisions that leave rates unchanged are not a shock
        if node in ("rbi_repo", "fed_rate") and re.search(r"unchanged|holds|hold rates|keeps rates|pause|status quo", window):
            continue
        direction = _direction(window, default)
        # "rupee falls" means USD/INR rises, so flip the sign when the rupee itself is the subject
        if node == "usdinr" and re.search(r"rupee|\binr\b", m.group(0)) and "usd" not in m.group(0):
            direction = -direction
        # crude-specific absolute targets, e.g. "crude to $110"
        mag = _magnitude(window)
        price = re.search(r"\$\s?(\d{2,3})", window)
        if node == "crude" and price:
            target = float(price.group(1))
            mag = max(0.3, min(2.0, abs(target - 80) / 15))
            direction = 1.0 if target >= 80 else -1.0
        found.setdefault(node, {"node": node, "direction": direction, "magnitude": mag})
    return list(found.values())


# ---------------------------------------------------------------------------
# Simulation
# ---------------------------------------------------------------------------
def propagate(shocks: List[Dict[str, Any]]) -> Dict[str, Any]:
    adj, _ = _adjacency()
    impact: Dict[str, float] = defaultdict(float)
    hops: Dict[str, int] = {}
    parents: Dict[str, List[Tuple[str, float, int, str]]] = defaultdict(list)
    for s in shocks:
        impact[s["node"]] += s["direction"] * s["magnitude"]
        hops[s["node"]] = 0

    for node in ORDER:
        val = impact.get(node, 0.0)
        if abs(val) < 1e-3:
            continue
        for tgt, w, lag, why in adj[node]:
            contrib = val * w * HOP_DAMPING
            if abs(contrib) < 0.02:
                continue
            impact[tgt] += contrib
            hops[tgt] = min(hops.get(tgt, 99), hops.get(node, 0) + 1)
            parents[tgt].append((node, contrib, lag, why))
    return {"impact": dict(impact), "hops": hops, "parents": parents}


def _score(x: float) -> int:
    return int(round(100 * math.tanh(x / 3)))


def simulate(query: str = "", shocks: Optional[List[Dict[str, Any]]] = None,
             live: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    shocks = shocks or parse_triggers(query)
    if not shocks:
        return {
            "query": query,
            "matched": False,
            "message": "No known macro driver found. Try e.g. 'crude oil spikes to $110', "
                       "'RBI cuts repo by 50 bps', 'weak monsoon', 'US tariffs on India'.",
            "drivers": [{"id": k, "label": v[0]} for k, v in NODES.items() if v[1] in ("event", "policy", "commodity")],
        }
    res = propagate(shocks)
    impact, hops, parents = res["impact"], res["hops"], res["parents"]
    live = live or {}

    sectors = []
    for node, val in impact.items():
        if not node.startswith("s_") or abs(val) < 0.03:
            continue
        chain = sorted(parents.get(node, []), key=lambda p: -abs(p[1]))
        sectors.append({
            "id": node,
            "label": NODES[node][0],
            "impact": round(val, 3),
            "direction": "UP" if val > 0 else "DOWN",
            "hops": hops.get(node, 1),
            "lag_days": min((p[2] for p in chain), default=0),
            "stocks": SECTOR_STOCKS.get(node, []),
            "drivers": [{"from": NODES[p[0]][0], "why": p[3], "contribution": round(p[1], 3)} for p in chain[:3]],
        })
    sectors.sort(key=lambda s: -abs(s["impact"]))

    pos = sum(s["impact"] for s in sectors if s["impact"] > 0)
    neg = -sum(s["impact"] for s in sectors if s["impact"] < 0)

    # Confidence: decays with hop distance; nudged by live price confirmation.
    if sectors:
        base = sum(0.92 ** s["hops"] for s in sectors) / len(sectors)
    else:
        base = 0.6
    confirm = 0.0
    for s in shocks:
        sym = NODES[s["node"]][2]
        q = live.get(sym) if sym else None
        if q and q.get("change_pct") is not None:
            same = (q["change_pct"] >= 0) == (s["direction"] > 0)
            confirm += 0.04 if same else -0.04
    confidence = max(0.35, min(0.97, base * 0.95 + confirm))

    # Graph for the UI (only reached nodes), laid out by hop depth
    reached = [n for n in ORDER if abs(impact.get(n, 0)) >= 0.03]
    depth = {n: hops.get(n, 0) for n in reached}
    columns: Dict[int, List[str]] = defaultdict(list)
    for n in reached:
        columns[depth[n]].append(n)
    nodes = []
    for d, ids in columns.items():
        ids.sort(key=lambda n: -abs(impact[n]))
        for i, n in enumerate(ids[:9]):
            label, kind, sym, unit = NODES[n]
            q = live.get(sym) if sym else None
            live_txt = None
            if q:
                live_txt = f"{q['price']:,.2f} {unit} ({q['change_pct_str']})".strip()
            nodes.append({
                "id": n,
                "label": label,
                "type": "opportunity" if n.startswith("s_") and impact[n] > 0 else ("risk" if n.startswith("s_") else kind),
                "impactDirection": "UP" if impact[n] > 0 else "DOWN",
                "impact": round(impact[n], 3),
                "description": live_txt or ("; ".join(p[3] for p in parents.get(n, [])[:2]) or "Scenario trigger"),
                "confidence": int(round(100 * 0.92 ** depth[n])),
                "x": 40 + d * 300,
                "y": 40 + i * 120,
                "stocks": SECTOR_STOCKS.get(n, []),
            })
    shown = {n["id"] for n in nodes}
    edges = []
    for tgt, plist in parents.items():
        for src, contrib, lag, why in plist:
            if src in shown and tgt in shown:
                edges.append({
                    "id": f"{src}->{tgt}", "source": src, "target": tgt,
                    "label": f"{'+' if contrib > 0 else ''}{contrib:.2f} · {lag}d",
                    "why": why, "weight": round(contrib, 3),
                })

    winners = [s for s in sectors if s["impact"] > 0][:5]
    losers = [s for s in sectors if s["impact"] < 0][:5]
    trig_txt = ", ".join(
        f"{NODES[s['node']][0]} {'↑' if s['direction'] > 0 else '↓'}" for s in shocks
    )
    return {
        "query": query,
        "matched": True,
        "shocks": [{**s, "label": NODES[s["node"]][0]} for s in shocks],
        "summary": f"Shock: {trig_txt}. Biggest beneficiaries: "
                   f"{', '.join(w['label'].split(' (')[0] for w in winners[:3]) or 'none'}; "
                   f"most exposed: {', '.join(l['label'].split(' (')[0] for l in losers[:3]) or 'none'}.",
        "scores": {
            "impact": _score(pos + neg),
            "risk": _score(neg),
            "opportunity": _score(pos),
            "confidence": round(confidence, 3),
        },
        "formula": {
            "propagation": "impact(child) += impact(parent) × elasticity × 0.85 (Kahn topological order)",
            "impact": "100 × tanh(Σ|sector impact| / 3)",
            "risk": "100 × tanh(Σ negative sector impact / 3)",
            "opportunity": "100 × tanh(Σ positive sector impact / 3)",
            "confidence": "mean(0.92^hops) ± 4% per live price confirming / contradicting the shock",
        },
        "sectors": sectors,
        "winners": winners,
        "losers": losers,
        "nodes": nodes,
        "edges": edges,
    }


def sectors_for_text(text: str, limit: int = 3) -> Dict[str, Any]:
    """Used by the news analyser to derive 1st/2nd/3rd-order effects."""
    shocks = parse_triggers(text)
    if not shocks:
        return {}
    res = propagate(shocks)
    impact, hops = res["impact"], res["hops"]
    by_hop: Dict[int, List[Tuple[str, float]]] = defaultdict(list)
    for n, v in impact.items():
        if abs(v) >= 0.05:
            by_hop[hops.get(n, 0)].append((n, v))
    for k in by_hop:
        by_hop[k].sort(key=lambda x: -abs(x[1]))

    def describe(items):
        return "; ".join(
            f"{NODES[n][0].split(' (')[0]} {'↑' if v > 0 else '↓'}" for n, v in items[:limit]
        )

    sector_hits = sorted(
        [(n, v) for n, v in impact.items() if n.startswith("s_") and abs(v) >= 0.05],
        key=lambda x: -abs(x[1]),
    )
    return {
        "first": describe(by_hop.get(0, []) + by_hop.get(1, [])[:1]),
        "second": describe(by_hop.get(1, [])[1:] + by_hop.get(2, [])) or describe(by_hop.get(1, [])),
        "third": describe(by_hop.get(3, []) + by_hop.get(4, [])) or describe(by_hop.get(2, [])[limit:]),
        "sectors": [NODES[n][0].split(" (")[0] for n, _ in sector_hits[:4]],
        "winners": [NODES[n][0].split(" (")[0] for n, v in sector_hits if v > 0][:2],
        "losers": [NODES[n][0].split(" (")[0] for n, v in sector_hits if v < 0][:2],
        "stocks": [s for n, _ in sector_hits[:3] for s in SECTOR_STOCKS.get(n, [])[:2]],
    }


def live_symbols() -> List[str]:
    return sorted({v[2] for v in NODES.values() if v[2]})
