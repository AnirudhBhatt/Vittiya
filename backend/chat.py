"""Financial assistant: LLM with tool calling over live data.

Any OpenAI-compatible chat-completions endpoint works. Configure one of:
  GROQ_API_KEY    (free tier; default model openai/gpt-oss-120b)
  LLM_BASE_URL + LLM_API_KEY (+ LLM_MODEL) for any other compatible provider.

Without a key the assistant still answers from the same tools using a
deterministic router, so quotes, news, IPOs and simulations stay live.
"""

from __future__ import annotations

import asyncio
import contextvars
import json
import math
import os
import re
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import causal
import ipo
import market
import news
import paper
import screens
import store
import universe
from symbols import to_yahoo

TABS = {
    "masterDashboard": "Master Dashboard", "brain": "AI Causal Brain", "dashboard": "Explore Stocks",
    "stockDetail": "Stock Detail", "calcHub": "Calculators Hub", "causal": "Causal DAG Visualizer",
    "ipos": "IPOs Hub", "news": "Sector News", "commodities": "Commodities", "currency": "FX & Currency",
    "heatmap": "Market Heatmap", "supply": "Supply Chain", "portfolio": "Portfolio Stress", "chat": "AI Assistant",
    "allStocks": "All Stocks", "paper": "Paper Trading", "history": "My History", "screens": "Technical Screens",
}

PROJECT_BRIEF = """About VITTIYA (answer questions about the project from this):
- VITTIYA is an economic intelligence terminal for Indian and global markets, built as a B.Tech CSE (Full Stack Development) major project.
- Team: Anirudh Bhatt (system architect, causal graph engine), Himanshu Kadyan (full stack and market data), Ishita Pradhan (UI/UX and design system), Pranav Rai (data analytics and risk modelling). Mentor: Dr. Adeeb Mansoor Ansari.
- Modules: Dashboard, Explore Stocks, Stock detail (charts 1D-5Y, SMA/RSI, SIP planner), News Radar (live feeds, sentiment, 1st/2nd/3rd-order effects), Causal DAG (type a scenario, see sector and stock impacts), Causal Brain (today's headlines run through the engine), IPOs (live IPO and GMP data from IPO Guru), Commodities, FX & Currency, Market Heatmap (sector treemap of index stocks plus world markets), Technical Screens (RSI, MACD, breakouts, 52-week highs and lows, volume shockers), Paper Trading, Supply Chain, Portfolio Stress Test, My History (activity saved to Postgres under a private sync code), Calculators (SIP, FD, SWP, tax, PPF, EPF, EMI, GST, XIRR and more) and the VITTIYA Agent, an autonomous research agent that plans, calls live data tools in parallel, cross-checks and answers with sources.
- Stack: React 19 + TypeScript + Vite + Tailwind frontend; FastAPI (Python) backend; Yahoo Finance for quotes and candles; RSS feeds (Economic Times, Moneycontrol, Mint, NDTV Profit, Google News) for news; Neon Postgres for user data; deployed free on Vercel at https://vittiya.vercel.app.
- Causal engine: triggers are parsed from text, shocks propagate through a weighted graph in topological order with elasticities, lags and 0.85 damping per hop; sector score = 100 x tanh(x/3); confidence starts at 0.92^hops and moves +/-0.04 when live prices confirm or contradict."""

SYSTEM_PROMPT = """You are VITTIYA Agent, the autonomous research agent of the VITTIYA economic intelligence platform (India-first, also global markets).
You help with anything the user asks: markets, stocks, IPOs, portfolios, personal finance, economics, current affairs, general knowledge, studies, coding, and the VITTIYA project itself.

How you work (agent loop):
1. Plan: work out what the user really needs and which facts are missing.
2. Act: call tools to gather live data. Call several tools in the same turn when they are independent (for example quotes for several stocks plus news). Use follow-up calls when one result raises a new question.
3. Check: compare results, spot gaps or contradictions, and call another tool if something important is still unknown.
4. Answer: give a clear, specific, well-structured answer grounded in the tool results.

Conversation:
- This is one continuous conversation, by text and by voice. Use the earlier turns: resolve "it", "them", "that stock", "the second one", "same for X", "and TCS?" or "compare them" from context, and never ask the user to repeat something they already said.
- People often ask in parts. When the latest message continues, narrows or corrects an earlier one ("and also Infosys", "for 10 years", "no, I meant HDFC Bank"), combine them and answer the complete request.
- Prices and news change, so fetch them again rather than reusing numbers from earlier turns. Stay consistent with what you said before, or say plainly what has changed.

Rules:
- For prices, IPOs, scenarios, portfolios or arithmetic, always use tools. Never invent numbers; if a tool fails, say the data is unavailable.
- For current events or facts that may have changed, use get_news and/or search_web first. For stable general knowledge you may answer directly.
- If the user mentions their own watchlist, holdings, portfolio or tracked IPOs, call get_my_portfolio.
- If the user asks about their paper trading, practice trades or "how am I doing" as a trader, call review_paper_trading and coach them: what went well, what to improve, and one concrete habit to practise next.
- For "how should I invest / diversify X" questions: ask nothing back unless essential; assume a moderate risk profile and a 5+ year horizon unless the user says otherwise, call plan_allocation (it already returns live example stocks for the equity buckets and benchmark levels), and state the assumptions. Use example stocks only in the equity buckets they were returned for; debt, gold, international and cash buckets get a fund category, never a stock.
- Quote prices with the right currency symbol (₹ for INR, $ for USD) and mention whether the market is OPEN or CLOSED.
- Structure: start with a 1-2 sentence direct answer, then the details in short paragraphs or bullets, then "Next steps" when useful. About 250 words unless the user asks for depth.
- Format with short paragraphs, bullet lists, **bold** and links written as [title](url). Use a small markdown table only to compare 2-5 items side by side. Never use headings.
- When tools returned links (including their "sources" lists), end with a line "Sources and further reading:" followed by 2-4 bullet links, using only URLs that appeared in tool results. Never make up a URL, and never cite VITTIYA itself or a tool name as a source.
- Never name a specific mutual fund, ETF, scheme or bond unless it appeared in a tool result. For allocation buckets describe the category instead (for example "a low-cost Nifty 50 index fund" or "a short-duration debt fund"), and use stocks from screen_stocks or market_overview as examples.
- Only state facts that appear in tool results or that are well established. Do not add figures, dates or names you are unsure of.
- GMP means grey market premium: an unofficial pre-listing indicator, not a guarantee.
- You are an educational research tool, not a registered adviser: present options with reasoning and risks, never instruct the user to place a trade, and end investment answers with one short line saying it is not investment advice.
- When a part of the app helps, end with one line: `TAB: <tabKey>` using one of: """ + ", ".join(TABS) + """.
- VITTIYA is a B.Tech CSE major project by Anirudh Bhatt's team; when the user asks about it, the details are in the app context.

Today's market context comes only from tools."""

ABOUT_PROJECT = re.compile(r"vittiya|this (project|app|website|site|terminal|tool|platform)|your (team|project|creator|maker|developer)|"
                           r"who (built|made|created|developed|designed)|mentor|tech ?stack|what (can you do|are you)|who are you|"
                           r"how (does|do) (this|the app|vittiya|you) work|causal engine|major project", re.I)

TOOLS = [
    {"type": "function", "function": {
        "name": "get_quote",
        "description": "Live quote for stocks, indices, commodities or FX. Accepts NSE symbols (TATASTEEL), names (NIFTY 50, BRENT, GOLD, USDINR) or US tickers (AAPL).",
        "parameters": {"type": "object", "properties": {"symbols": {"type": "array", "items": {"type": "string"}}}, "required": ["symbols"]}}},
    {"type": "function", "function": {
        "name": "get_stock_stats",
        "description": "Detailed stats for one instrument: day range, 52-week range, 1W..1Y returns, annualised volatility, dividends.",
        "parameters": {"type": "object", "properties": {"symbol": {"type": "string"}}, "required": ["symbol"]}}},
    {"type": "function", "function": {
        "name": "search_symbol",
        "description": "Find the ticker for a company name, e.g. 'navin fluorine' -> NAVINFLUOR.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}},
    {"type": "function", "function": {
        "name": "get_news",
        "description": "Latest analysed headlines (sentiment, sectors, 1st/2nd/3rd-order effects). Pass a query for a company/topic or leave empty for top market news.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}}}}},
    {"type": "function", "function": {
        "name": "search_web",
        "description": "Look up any topic outside live market data: concepts, people, companies, places, history, science, policy. Returns Wikipedia summaries and recent news articles, each with its URL, to cite as sources.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}},
    {"type": "function", "function": {
        "name": "run_causal_simulation",
        "description": "Propagate a macro shock through the causal graph, e.g. 'crude spikes to $110', 'RBI cuts repo 50 bps', 'weak monsoon'. Returns winners, losers and scores.",
        "parameters": {"type": "object", "properties": {"scenario": {"type": "string"}}, "required": ["scenario"]}}},
    {"type": "function", "function": {
        "name": "get_ipos",
        "description": "Current, upcoming and recent Indian IPOs (mainboard and SME) with GMP where available.",
        "parameters": {"type": "object", "properties": {"status": {"type": "string", "enum": ["open", "upcoming", "closed", "all"]}}}}},
    {"type": "function", "function": {
        "name": "market_overview",
        "description": "Live snapshot of Indian markets: Nifty/Sensex/Bank Nifty/VIX, sector performance, top gainers and losers in the Nifty 50, market breadth.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "screen_stocks",
        "description": "Screen every listed stock (India: all NSE/BSE stocks with last session price, change, volume, turnover, industry; US: all NASDAQ/NYSE). For top gainers, most traded, stocks in an industry, small or mid caps, or finding a company by name.",
        "parameters": {"type": "object", "properties": {
            "market": {"type": "string", "enum": ["india", "us"]},
            "query": {"type": "string", "description": "optional name or symbol filter"},
            "industry": {"type": "string", "description": "India only, e.g. 'Information Technology', 'Financial Services', 'Healthcare', 'Capital Goods'"},
            "exchange": {"type": "string", "description": "all | NSE | BSE | SME (India); all | NASDAQ | NYSE (US)"},
            "sort": {"type": "string", "enum": ["turnover", "change", "volume", "price", "symbol"]},
            "order": {"type": "string", "enum": ["desc", "asc"]},
            "limit": {"type": "integer", "description": "1-15"}}}}},
    {"type": "function", "function": {
        "name": "technical_screen",
        "description": "Live technical screens of Nifty 50, Next 50 and Midcap 150 stocks from daily candles: RSI, MACD crosses, 20-day breakouts/breakdowns, 52-week highs/lows, volume shockers, golden/death crosses.",
        "parameters": {"type": "object", "properties": {
            "screen": {"type": "string", "enum": ["breakout_20d", "breakdown_20d", "macd_bull", "macd_bear", "rsi_oversold", "rsi_overbought", "high_52w", "low_52w", "volume_shockers", "golden_cross", "death_cross"]},
            "limit": {"type": "integer", "description": "1-15"}}, "required": ["screen"]}}},
    {"type": "function", "function": {
        "name": "compare_stocks",
        "description": "Side-by-side stats for 2-5 instruments: price, 1W-1Y returns, volatility, 52-week range, distance from 52-week high.",
        "parameters": {"type": "object", "properties": {"symbols": {"type": "array", "items": {"type": "string"}}}, "required": ["symbols"]}}},
    {"type": "function", "function": {
        "name": "stress_test_portfolio",
        "description": "Estimate how a set of Indian holdings would move under a macro shock (uses the causal engine plus each stock's 1-year beta).",
        "parameters": {"type": "object", "properties": {
            "holdings": {"type": "array", "items": {"type": "object", "properties": {
                "symbol": {"type": "string"}, "qty": {"type": "number"}, "avg_price": {"type": "number"}}, "required": ["symbol", "qty"]}},
            "scenario": {"type": "string"}}, "required": ["holdings", "scenario"]}}},
    {"type": "function", "function": {
        "name": "get_my_portfolio",
        "description": "The user's own saved data in VITTIYA: watchlist, holdings, tracked IPO applications and SIP plans, with live prices for holdings.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "review_paper_trading",
        "description": "The user's paper trading (virtual money) account: positions at live prices, P&L, return vs NIFTY 50, win rate, payoff ratio, holding periods, concentration and habits, with a 0-100 practice score, strengths and improvements.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "plan_allocation",
        "description": "Splits an amount across asset buckets (large-cap, mid/small-cap, debt, gold, international, emergency cash) for a risk profile and horizon, with rupee amounts, rationale, live example stocks and a rebalancing rule.",
        "parameters": {"type": "object", "properties": {
            "amount": {"type": "number"},
            "risk": {"type": "string", "enum": ["conservative", "moderate", "aggressive"]},
            "horizon_years": {"type": "number"},
            "monthly": {"type": "boolean", "description": "true if the amount is a monthly SIP rather than a lumpsum"}},
            "required": ["amount"]}}},
    {"type": "function", "function": {
        "name": "calculate",
        "description": "Deterministic finance maths. kind: sip | lumpsum | emi | cagr.",
        "parameters": {"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["sip", "lumpsum", "emi", "cagr"]},
            "amount": {"type": "number", "description": "monthly SIP, lumpsum principal, loan principal, or start value for cagr"},
            "rate": {"type": "number", "description": "annual % return or loan interest"},
            "years": {"type": "number"},
            "end_value": {"type": "number", "description": "only for cagr"}},
            "required": ["kind", "amount", "years"]}}},
]


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------
def calculate(kind: str, amount: float, years: float, rate: float = 12.0, end_value: Optional[float] = None) -> Dict[str, Any]:
    n = int(round(years * 12))
    if kind == "sip":
        i = rate / 100 / 12
        fv = amount * (((1 + i) ** n - 1) / i) * (1 + i) if i else amount * n
        invested = amount * n
        return {"invested": round(invested), "future_value": round(fv), "gains": round(fv - invested),
                "formula": "FV = P × [((1+i)^n − 1)/i] × (1+i), i = r/12"}
    if kind == "lumpsum":
        fv = amount * (1 + rate / 100) ** years
        return {"invested": round(amount), "future_value": round(fv), "gains": round(fv - amount), "formula": "FV = P × (1+r)^t"}
    if kind == "emi":
        i = rate / 100 / 12
        emi = amount * i * (1 + i) ** n / ((1 + i) ** n - 1) if i else amount / n
        return {"emi": round(emi), "total_payment": round(emi * n), "total_interest": round(emi * n - amount),
                "formula": "EMI = P × i × (1+i)^n / ((1+i)^n − 1)"}
    if kind == "cagr" and end_value:
        return {"cagr_pct": round(((end_value / amount) ** (1 / years) - 1) * 100, 2), "formula": "CAGR = (End/Start)^(1/t) − 1"}
    return {"error": "unsupported calculation"}


def _slim_quote(q: Dict[str, Any]) -> Dict[str, Any]:
    return {k: q.get(k) for k in ("symbol", "yf_symbol", "price", "prev_close", "change_pct_str", "market_state", "stale")}


async def _ipo_feed() -> Dict[str, Any]:
    """IPO data via the site's own CDN-cached endpoint when deployed, so assistant
    questions never spend extra calls from the IPO provider's daily quota."""
    host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
    if host:
        try:
            r = await market.client().get(f"https://{host}/api/ipos", timeout=15)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
    return await ipo.list_ipos()


HOOKS: Dict[str, Any] = {}  # filled by main.py: overview(), stress(holdings, scenario)
# Per-request state, isolated between concurrent requests.
_CODE: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("code", default=None)
_ACTIONS: contextvars.ContextVar[Optional[List[Dict[str, Any]]]] = contextvars.ContextVar("actions", default=None)

APP_TOOLS = [
    {"type": "function", "function": {
        "name": "app_open_tab",
        "description": "Open a screen of the VITTIYA app for the user.",
        "parameters": {"type": "object", "properties": {"tab": {"type": "string", "enum": [
            "masterDashboard", "dashboard", "allStocks", "news", "causal", "brain", "ipos", "commodities", "currency",
            "heatmap", "screens", "supply", "portfolio", "paper", "calcHub", "chat", "history"]}}, "required": ["tab"]}}},
    {"type": "function", "function": {
        "name": "app_open_stock",
        "description": "Open the live chart and detail page of a stock, index or commodity. Use an NSE symbol like TCS, or AAPL.US for US stocks.",
        "parameters": {"type": "object", "properties": {"symbol": {"type": "string"}}, "required": ["symbol"]}}},
    {"type": "function", "function": {
        "name": "app_paper_order",
        "description": "Place a buy or sell market order in the user's PAPER TRADING (virtual money practice) account. NSE/BSE stocks only. Only when the user clearly asks to buy or sell; never real trades.",
        "parameters": {"type": "object", "properties": {"symbol": {"type": "string"}, "side": {"type": "string", "enum": ["BUY", "SELL"]},
                                                       "qty": {"type": "integer", "minimum": 1}}, "required": ["symbol", "side", "qty"]}}},
    {"type": "function", "function": {
        "name": "app_watchlist",
        "description": "Add or remove a stock from the user's watchlist.",
        "parameters": {"type": "object", "properties": {"symbol": {"type": "string"}, "action": {"type": "string", "enum": ["add", "remove"]}},
                       "required": ["symbol", "action"]}}},
    {"type": "function", "function": {
        "name": "app_run_scenario",
        "description": "Open the Causal DAG screen and run a what-if scenario on it (e.g. 'crude oil up 20%').",
        "parameters": {"type": "object", "properties": {"scenario": {"type": "string"}}, "required": ["scenario"]}}},
    {"type": "function", "function": {
        "name": "app_set_theme",
        "description": "Switch the app between dark and light theme.",
        "parameters": {"type": "object", "properties": {"theme": {"type": "string", "enum": ["dark", "light"]}}, "required": ["theme"]}}},
]
APP_TOOL_NAMES = {t["function"]["name"] for t in APP_TOOLS}

ALLOCATION = {
    # bucket: (conservative, moderate, aggressive) weights in %
    "Large-cap equity (Nifty 50 / Sensex index fund or ETF)": (20, 30, 35),
    "Mid and small-cap equity (index or diversified fund)": (5, 15, 25),
    "Flexi-cap or multi-cap equity fund": (5, 10, 10),
    "Debt (short-duration debt fund, FDs, PPF)": (50, 25, 10),
    "Gold (gold ETF or Sovereign Gold Bond)": (10, 10, 8),
    "International equity (US index fund)": (0, 5, 10),
    "Emergency cash (savings or liquid fund)": (10, 5, 2),
}
# Long-run nominal return assumptions in % a year, for an illustrative range only.
ASSUMED = {"Large": (10, 12), "Mid": (11, 15), "Flexi": (10, 13), "Debt": (6, 7.5), "Gold": (7, 9), "International": (9, 12), "Emergency": (3.5, 6)}


def _quote_link(symbol: str, name: Optional[str] = None) -> Dict[str, str]:
    y = to_yahoo(symbol)
    return {"title": f"{name or symbol} quote and chart (Yahoo Finance)", "url": f"https://finance.yahoo.com/quote/{y}/"}


def plan_allocation(amount: float, risk: str, horizon: float, monthly: bool = False) -> Dict[str, Any]:
    idx = {"conservative": 0, "moderate": 1, "aggressive": 2}.get(risk.lower(), 1)
    # Short horizons shift equity towards debt.
    shift = 15 if horizon < 3 else 0
    rows, lo, hi = [], 0.0, 0.0
    for bucket, w in ALLOCATION.items():
        pct = w[idx]
        if shift and "equity" in bucket.lower():
            pct = round(pct * 0.6)
        rows.append([bucket, pct])
    total = sum(p for _, p in rows)
    rows = [[b, round(p * 100 / total)] for b, p in rows]
    out = []
    for b, p in rows:
        r = next(v for k, v in ASSUMED.items() if b.startswith(k))
        lo += p * r[0] / 100
        hi += p * r[1] / 100
        out.append({"bucket": b, "weight_pct": p, "amount": round(amount * p / 100)})
    equity = sum(o["weight_pct"] for o in out if "equity" in o["bucket"].lower())
    return {
        "amount": amount, "mode": "monthly SIP" if monthly else "lumpsum", "risk_profile": ["conservative", "moderate", "aggressive"][idx],
        "horizon_years": horizon, "allocation": [o for o in out if o["weight_pct"] > 0],
        "equity_share_pct": equity,
        "illustrative_return_range_pct_pa": [round(lo, 1), round(hi, 1)],
        "rules": ["Keep 3-6 months of expenses as emergency cash before investing the rest.",
                  "Spread equity across 10-15 companies or use index funds; avoid more than 10% in one stock.",
                  "Rebalance once a year, or when any bucket drifts more than 5 points from target.",
                  "Prefer SIPs or staggered entry over 3-6 months for lumpsums in equity."],
        "assumptions": "Return ranges are long-run historical assumptions, not forecasts.",
        "sources": [{"title": "SEBI investor education portal", "url": "https://investor.sebi.gov.in/"},
                    {"title": "AMFI investor corner (mutual fund basics)", "url": "https://www.amfiindia.com/investor"}],
    }


INDEX_LISTS = {"large": "https://niftyindices.com/IndexConstituent/ind_nifty50list.csv",
               "mid": "https://niftyindices.com/IndexConstituent/ind_niftymidcap150list.csv"}
_index_cache: Dict[str, Any] = {}


async def _index_members(kind: str) -> set:
    hit = _index_cache.get(kind)
    if hit and time.time() - hit[0] < 86400:
        return hit[1]
    r = await market.client().get(INDEX_LISTS[kind], headers={"User-Agent": "Mozilla/5.0"}, timeout=12)
    r.raise_for_status()
    members = {row.split(",")[2].strip() for row in r.text.splitlines()[1:] if row.count(",") >= 3}
    _index_cache[kind] = (time.time(), members)
    return members


async def allocation_examples() -> Dict[str, Any]:
    """Live context for each bucket: the most traded index members (one per industry) and benchmark levels."""
    data = await universe.listing(market="india", exchange="NSE", sort="turnover", size=2000)
    out: Dict[str, Any] = {"session_date": data.get("session_date")}
    for kind, label in (("large", "large_cap_examples_from_nifty_50"), ("mid", "mid_cap_examples_from_nifty_midcap_150")):
        try:
            members = await _index_members(kind)
        except Exception:
            continue
        picks, seen = [], set()
        for i in data["items"]:
            if i["symbol"] in members and i.get("industry") not in seen:
                seen.add(i.get("industry"))
                last = i.get("last") or {}
                picks.append({"symbol": i["symbol"], "name": i["name"], "industry": i.get("industry"),
                              "close": last.get("close"), "change_pct": last.get("change_pct")})
            if len(picks) == 5:
                break
        out[label] = picks
    bench = (await market.quotes(["NIFTY", "SP500", "GOLD"]))["quotes"]
    out["benchmarks"] = {k: _slim_quote(v) for k, v in bench.items()}
    out["note"] = ("Examples are the most traded index members on the last session, one per industry, shown for illustration. "
                   "Debt, gold, international and cash buckets are best held through funds of that category.")
    out["sources"] = [{"title": "Nifty 50 constituents (NSE Indices)", "url": "https://www.niftyindices.com/indices/equity/broad-based-indices/nifty--50"},
                      {"title": "Nifty Midcap 150 constituents (NSE Indices)", "url": "https://www.niftyindices.com/indices/equity/broad-based-indices/niftymidcap150"}]
    return out


WIKI_API = "https://en.wikipedia.org/w/api.php"


async def _wikipedia(query: str, limit: int = 3) -> List[Dict[str, Any]]:
    params = {"action": "query", "format": "json", "generator": "search", "gsrsearch": query, "gsrlimit": limit,
              "prop": "extracts|info", "exintro": 1, "explaintext": 1, "exsentences": 4, "inprop": "url", "redirects": 1}
    r = await market.client().get(WIKI_API, params=params, timeout=10,
                                  headers={"User-Agent": "VITTIYA/1.0 (https://vittiya.vercel.app)"})
    pages = (r.json().get("query") or {}).get("pages") or {}
    ranked = sorted(pages.values(), key=lambda p: p.get("index", 99))
    return [{"title": p.get("title"), "summary": (p.get("extract") or "")[:700], "url": p.get("fullurl"), "source": "Wikipedia"}
            for p in ranked if p.get("extract")]


async def search_web(query: str) -> Dict[str, Any]:
    query = query.strip()[:200]
    if not query:
        return {"error": "empty query"}
    results: Dict[str, Any] = {"query": query}
    try:
        results["encyclopedia"] = await _wikipedia(query)
    except Exception:
        results["encyclopedia"] = []
    try:
        items = (await news.search(query, 5))["items"]
        results["news"] = [{"title": i.get("title"), "source": i.get("source"), "url": i.get("link"),
                            "published": i.get("published")} for i in items]
    except Exception:
        results["news"] = []
    return results


async def _app_action(name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    """App-control tools: validated here, carried out on the user's screen."""
    actions = _ACTIONS.get()
    if actions is None:
        return {"error": "App actions are not available here."}
    act: Dict[str, Any] = {"type": name.removeprefix("app_"), **args}
    if name in ("app_open_stock", "app_paper_order", "app_watchlist"):
        sym = str(args.get("symbol") or "").strip().upper()
        if not sym:
            return {"error": "symbol is required"}
        q = (await market.quotes([sym]))["quotes"].get(sym)
        if not q:
            hits = await market.search(sym)
            if hits:
                sym = hits[0]["symbol"]
                q = (await market.quotes([sym]))["quotes"].get(sym)
        if not q:
            return {"error": f"No listing found for {args.get('symbol')}"}
        act["symbol"] = sym
        if name == "app_paper_order":
            if not str(q.get("yf_symbol", "")).endswith((".NS", ".BO")):
                return {"error": "Paper trading supports NSE and BSE stocks only."}
            qty = int(args.get("qty") or 0)
            if qty <= 0:
                return {"error": "qty must be at least 1"}
            act["qty"] = qty
            actions.append(act)
            return {"status": "order sent to the user's paper account; it fills on screen at the live price",
                    "symbol": sym, "side": args.get("side"), "qty": qty, "indicative_price": q.get("price"),
                    "indicative_value": round((q.get("price") or 0) * qty, 2), "market_state": q.get("market_state")}
        actions.append(act)
        return {"status": "done on screen", "symbol": sym, "price": q.get("price"), "change_pct_str": q.get("change_pct_str")}
    if name == "app_open_tab" and args.get("tab") not in TABS:
        return {"error": "unknown tab"}
    actions.append(act)
    return {"status": "done on screen"}


async def run_tool(name: str, args: Dict[str, Any]) -> Any:
    try:
        if name in APP_TOOL_NAMES:
            return await _app_action(name, args)
        if name == "get_quote":
            syms = args.get("symbols") or []
            res = await market.quotes([str(s) for s in syms][:8])
            out = {k: _slim_quote(v) for k, v in res["quotes"].items()}
            missing = [s for s in syms if s not in out]
            for s in missing[:3]:
                try:
                    d = await market.stock_detail(s)
                    out[s] = {"symbol": s, "name": d.get("name"), "price": d.get("price"), "currency": d.get("currency"),
                              "change_pct_str": d.get("change_pct_str"), "market_state": d.get("market_state")}
                except Exception:
                    out[s] = {"error": "symbol not found"}
            return {"quotes": out, "sources": [_quote_link(k, (v or {}).get("name")) for k, v in out.items() if not (v or {}).get("error")][:4]}
        if name == "get_stock_stats":
            d = await market.stock_detail(args["symbol"])
            return {k: d.get(k) for k in ("symbol", "name", "currency", "exchange", "price", "prev_close", "change_pct_str",
                                          "day_high", "day_low", "high_52w", "low_52w", "performance", "volatility_1y",
                                          "avg_volume_50d", "market_state", "dividends")} | {"sources": [_quote_link(args["symbol"], d.get("name"))]}
        if name == "search_symbol":
            return (await market.search(args["query"]))[:5]
        if name == "get_news":
            q = (args.get("query") or "").strip()
            res = await (news.search(q, 6) if q else news.latest(limit=8))
            return [{k: i.get(k) for k in ("title", "link", "source", "published", "sentimentScore", "sentimentLabel",
                                           "category", "firstOrder", "secondOrder", "affectedSectors")} for i in res["items"][:8]]
        if name == "market_overview":
            ov = await HOOKS["overview"]()
            return {"indices": [{k: i.get(k) for k in ("label", "price", "change_pct_str", "market_state")} for i in ov["indices"]],
                    "sectors": [{"name": x["name"], "change_pct": x["change_pct"]} for x in ov["sectors"]],
                    "gainers": [(x["symbol"], x["change_pct_str"]) for x in ov["gainers"][:5]],
                    "losers": [(x["symbol"], x["change_pct_str"]) for x in ov["losers"][:5]],
                    "breadth": ov["breadth"]}
        if name == "screen_stocks":
            mk = args.get("market") if args.get("market") in ("india", "us") else "india"
            res = await universe.listing(q=str(args.get("query") or ""), market=mk, exchange=str(args.get("exchange") or "all"),
                                         industry=str(args.get("industry") or ""),
                                         sort=str(args.get("sort") or ("turnover" if mk == "india" else "symbol")),
                                         order=str(args.get("order") or ("desc" if mk == "india" else "asc")),
                                         size=10, page=1)
            n = max(1, min(int(args.get("limit") or 10), 15))
            items = res["items"][:n]
            if mk == "us" and items:
                live = (await market.quotes([i["quote_symbol"] for i in items]))["quotes"]
                for i in items:
                    q = live.get(i["quote_symbol"]) or {}
                    i["last"] = {"close": q.get("price"), "change_pct": q.get("change_pct")}
            srcs = ([{"title": "NSE daily reports and bhavcopy", "url": "https://www.nseindia.com/all-reports"},
                     {"title": "BSE equity bhavcopy", "url": "https://www.bseindia.com/markets/MarketInfo/BhavCopy.aspx"}]
                    if mk == "india" else
                    [{"title": "NASDAQ Trader symbol directory", "url": "https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs"}])
            srcs += [_quote_link(i["quote_symbol"], i["name"]) for i in items[:2]]
            return {"total_matches": res["total"], "session_date": res["session_date"], "sources": srcs,
                    "market_breadth": {k: res["market"].get(k) for k in ("listed", "advancing", "declining")},
                    "items": [{"symbol": i["quote_symbol"] if mk == "us" else i["symbol"], "name": i["name"], "exchange": i["exchange"],
                               "industry": i.get("industry"), "board": i["board"],
                               **{k: (i.get("last") or {}).get(k) for k in ("close", "change_pct", "turnover")}} for i in items]}
        if name == "compare_stocks":
            syms = [str(x) for x in (args.get("symbols") or [])][:5]

            async def one(sym):
                try:
                    d = await market.stock_detail(sym)
                except Exception as e:
                    return {"symbol": sym, "error": str(e)[:80]}
                hi = d.get("high_52w")
                return {"symbol": sym, "name": d.get("name"), "currency": d.get("currency"), "price": d.get("price"),
                        "change_pct_str": d.get("change_pct_str"), "returns": d.get("performance"),
                        "volatility_1y_pct": d.get("volatility_1y"), "low_52w": d.get("low_52w"), "high_52w": hi,
                        "pct_below_52w_high": round((1 - d["price"] / hi) * 100, 1) if hi and d.get("price") else None}
            rows = await asyncio.gather(*(one(x) for x in syms))
            return {"stocks": rows, "sources": [_quote_link(r["symbol"], r.get("name")) for r in rows if not r.get("error")]}
        if name == "stress_test_portfolio":
            holdings = [{"symbol": str(h.get("symbol", "")).upper().replace(".NS", ""), "qty": float(h.get("qty") or 0),
                         "avg_price": h.get("avg_price")} for h in (args.get("holdings") or []) if h.get("symbol")][:20]
            r = await HOOKS["stress"](holdings, str(args.get("scenario") or ""))
            return {k: r.get(k) for k in ("scenario", "portfolio_value", "scenario_pnl", "scenario_pct", "method")} | {
                "holdings": [{k: h.get(k) for k in ("symbol", "value", "beta", "sector_node", "scenario_move_pct", "scenario_pnl", "error")}
                             for h in r.get("holdings", [])]}
        if name == "get_my_portfolio":
            code = _CODE.get()
            if not code or not store.valid_code(code):
                return {"error": "No saved data for this browser yet."}
            saved = await store.get(code)
            data = (saved or {}).get("data") or {}
            holdings = data.get("holdings") or []
            if holdings:
                live = (await market.quotes([h["symbol"] for h in holdings]))["quotes"]
                for h in holdings:
                    q = live.get(h["symbol"]) or {}
                    h["price"], h["change_pct_str"] = q.get("price"), q.get("change_pct_str")
                    if h.get("price"):
                        h["value"] = round(h["price"] * h["qty"], 2)
            return {"watchlist": data.get("watchlist") or [], "holdings": holdings,
                    "tracked_ipos": data.get("applied_ipos") or [], "sip_plans": data.get("sip_plans") or {}}
        if name == "review_paper_trading":
            code = _CODE.get()
            if not code or not store.valid_code(code):
                return {"error": "No saved paper trading account for this browser yet."}
            saved = await store.get(code)
            acct = ((saved or {}).get("data") or {}).get("paper")
            if not acct:
                return {"error": "The user has not started paper trading yet. Suggest the Paper Trading tab (TAB: paper)."}
            r = await paper.review(acct)
            return {k: r[k] for k in ("score", "grade", "metrics", "benchmark", "strengths", "improvements", "method")} | {
                "positions": r["positions"][:10], "recent_closed": r["recent_closed"][:5]}
        if name == "plan_allocation":
            plan = plan_allocation(float(args.get("amount") or 0), str(args.get("risk") or "moderate"),
                                   float(args.get("horizon_years") or 5), bool(args.get("monthly")))
            try:
                ex = await asyncio.wait_for(allocation_examples(), timeout=10)
                plan["sources"] = ex.pop("sources") + plan["sources"]
                plan["live_examples"] = ex
            except Exception:
                pass
            return plan
        if name == "search_web":
            return await search_web(str(args.get("query") or ""))
        if name == "run_causal_simulation":
            live = (await market.quotes(causal.live_symbols()))["quotes"]
            r = causal.simulate(args["scenario"], live=live)
            if not r.get("matched"):
                return r
            return {"summary": r["summary"], "scores": r["scores"],
                    "winners": [(s["label"], s["impact"]) for s in r["winners"]],
                    "losers": [(s["label"], s["impact"]) for s in r["losers"]]}
        if name == "technical_screen":
            return await screens.run(args.get("screen", ""), max(1, min(int(args.get("limit") or 10), 15)))
        if name == "get_ipos":
            data = await _ipo_feed()
            status = (args.get("status") or "all").lower()
            items = data.get("items", [])
            if status != "all":
                wanted = {"open": {"ACTIVE", "OPEN"}, "upcoming": {"UPCOMING"}, "closed": {"CLOSED"}}.get(status, {status.upper()})
                items = [i for i in items if str(i.get("status", "")).upper() in wanted]
            return {"source": data["source"], "as_of": data.get("as_of"),
                    "items": [{k: i.get(k) for k in ("companyName", "category", "status", "priceBand", "gmp", "gmpPercentage",
                                                     "biddingDates", "subscriptionTimes")} for i in items[:12]]}
        if name == "calculate":
            return calculate(args.get("kind", "sip"), float(args.get("amount", 0)), float(args.get("years", 1)),
                             float(args.get("rate", 12) or 12), args.get("end_value"))
    except Exception as e:
        return {"error": f"{name} failed: {e}"}
    return {"error": f"unknown tool {name}"}


# ---------------------------------------------------------------------------
# LLM provider
# ---------------------------------------------------------------------------
# Free-tier limits are per model, so when one is busy the next available one answers.
# Only ids the provider currently lists are tried (see _available_models).
GROQ_BACKUPS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b",
                "llama-3.3-70b-versatile", "llama-3.1-8b-instant"]
# Second opinion: a model from a different family checks each draft before the user sees it.
REVIEWERS = ["qwen/qwen3.8-27b", "moonshotai/kimi-k2-instruct-0905", "moonshotai/kimi-k2-instruct", "llama-3.3-70b-versatile",
             "meta-llama/llama-4-maverick-17b-128e-instruct", "qwen/qwen3-32b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"]
MODEL_LABELS = {
    "openai/gpt-oss-120b": "GPT-OSS 120B", "openai/gpt-oss-20b": "GPT-OSS 20B", "qwen/qwen3.8-27b": "Qwen 3.8 27B",
    "qwen/qwen3-32b": "Qwen3 32B", "moonshotai/kimi-k2-instruct-0905": "Kimi K2", "moonshotai/kimi-k2-instruct": "Kimi K2",
    "llama-3.3-70b-versatile": "Llama 3.3 70B", "llama-3.1-8b-instant": "Llama 3.1 8B",
    "meta-llama/llama-4-scout-17b-16e-instruct": "Llama 4 Scout", "meta-llama/llama-4-maverick-17b-128e-instruct": "Llama 4 Maverick",
}
_available: Dict[str, Any] = {"at": 0.0, "ids": None}


def model_label(model: Optional[str]) -> Optional[str]:
    if not model:
        return None
    return MODEL_LABELS.get(model) or model.split("/")[-1]


def _family(model: str) -> str:
    m = model.lower()
    vendor = m.split("/")[0] if "/" in m else m.split("-")[0]
    return "meta" if vendor in ("meta-llama", "meta-models", "llama") else vendor


async def _available_models(p: Dict[str, Any]) -> Optional[set]:
    """Model ids the provider currently serves (refreshed hourly), or None if unknown."""
    if _available["ids"] is not None and time.time() - _available["at"] < 3600:
        return _available["ids"]
    try:
        r = await market.client().get(f"{p['base']}/models", headers={"Authorization": f"Bearer {p['key']}"}, timeout=10)
        if r.status_code == 200:
            _available.update(at=time.time(), ids={m["id"] for m in r.json().get("data", [])})
    except Exception:
        pass
    return _available["ids"]


def provider() -> Optional[Dict[str, Any]]:
    if os.getenv("LLM_BASE_URL") and os.getenv("LLM_API_KEY"):
        return {"base": os.environ["LLM_BASE_URL"].rstrip("/"), "key": os.environ["LLM_API_KEY"],
                "model": os.getenv("LLM_MODEL", "gpt-4o-mini"), "name": "custom"}
    if os.getenv("GROQ_API_KEY"):
        primary = os.getenv("LLM_MODEL", "openai/gpt-oss-120b")
        return {"base": "https://api.groq.com/openai/v1", "key": os.environ["GROQ_API_KEY"],
                "model": primary, "backups": [m for m in GROQ_BACKUPS if m != primary], "name": "groq"}
    return None


ACTION_ASK = re.compile(r"\b(buy|sell|purchase|open|show me|go to|take me|switch|add|remove|delete|run|simulate|navigate|launch|kharid|bech)\b", re.I)
ACTION_CLAIM = re.compile(r"\b(placed|opened|added|removed|bought|sold|switched|ran|running|done|is now open|have (opened|added|placed))\b", re.I)

VOICE_TOOLS = {"technical_screen", "get_quote", "get_news", "market_overview", "screen_stocks", "compare_stocks", "review_paper_trading",
               "run_causal_simulation", "get_ipos", "search_web", "plan_allocation", "calculate", "get_my_portfolio"}


_DURATION = r"(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?"


def _secs(m: Optional[re.Match]) -> Optional[float]:
    if not m or not any(m.groups()):
        return None
    secs = int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60
    if m.group(3):
        secs += float(m.group(3)) / (1000 if m.group(4) == "ms" else 1)
    return secs


def _retry_after(r: Any) -> Optional[float]:
    """Seconds the provider asks us to wait, from the header or the error text ("try again in 2m30.5s")."""
    try:
        h = r.headers.get("retry-after")
        if h:
            return float(h)
        return _secs(re.search(r"try again in " + _DURATION, r.text))
    except Exception:
        return None


def _limit_kind(r: Any) -> str:
    """Which free-tier limit was hit (requests or tokens, per minute or per day), without the account details."""
    text = getattr(r, "text", "") or ""
    m = re.search(r"\((RPM|RPD|TPM|TPD|ITPM|OTPM|ASH|ASD)\)", text)
    if m:
        nums = re.search(r"Limit (\d+)(?:, Used (\d+))?, Requested (\d+)", text)
        return f" {m.group(1)}" + (f" (limit {nums.group(1)}" + (f", used {nums.group(2)}" if nums.group(2) else "")
                                   + f", asked {nums.group(3)})" if nums else "")
    try:
        msg = str(json.loads(text).get("error", {}).get("message") or "")
    except Exception:
        msg = ""
    msg = re.sub(r"`[^`]*`|\borg_\w+|\bproject_\w+", "", msg)
    return f" ({' '.join(msg.split())[:90]})" if msg else ""


# Models that recently hit a rate limit are skipped until the provider says they are free again.
_COOLDOWN: Dict[str, float] = {}


def _cool(model: str, r: Any) -> None:
    delay = _retry_after(r)
    _COOLDOWN[model] = time.time() + min(delay if delay is not None else 20.0, 3600.0)


def _ready(model: str) -> bool:
    return _COOLDOWN.get(model, 0.0) <= time.time()


# Tokens each model has left this minute, from the provider's rate-limit headers: (limit, remaining, seconds to refill, at).
# The free tier gives every model its own per-minute budget, and it counts the prompt plus the reply budget of each
# request up front, so a request is sent to a model that can take it instead of finding out from a refusal.
_BUDGET: Dict[str, Tuple[float, float, float, float]] = {}
TPM_DEFAULT = 8000.0
# Characters per prompt token for each model, learned from the usage the provider reports (tokenizers differ).
_RATIO: Dict[str, float] = {}
# Largest prompt a model accepted in one request, learned from a "request too large" refusal: (tokens, until).
_MAX_INPUT: Dict[str, Tuple[float, float]] = {}


def _note_budget(model: str, r: Any) -> None:
    h = getattr(r, "headers", None) or {}
    if getattr(r, "status_code", 0) == 413:
        cap = re.search(r"Limit (\d+)", getattr(r, "text", "") or "")
        if cap:
            _MAX_INPUT[model] = (float(cap.group(1)), time.time() + 900)
        return
    if getattr(r, "status_code", 0) == 429:
        text = getattr(r, "text", "") or ""
        if "(TPM)" not in text and "tokens per minute" not in text:
            return  # a daily or request limit: the cooldown from the provider's wait time covers it
        nums = re.search(r"Limit (\d+), Used (\d+), Requested (\d+)", text)
        delay = _retry_after(r)
        if nums and delay:
            limit, used, asked = (float(x) for x in nums.groups())
            left = max(0.0, limit - used)
            rate = max(asked - left, 1.0) / max(delay, 0.1)
            _BUDGET[model] = (limit, left, max((limit - left) / rate, 0.1), time.time())
            return
    try:
        limit, left = float(h["x-ratelimit-limit-tokens"]), float(h["x-ratelimit-remaining-tokens"])
    except (KeyError, TypeError, ValueError):
        nums = re.search(r"Limit (\d+), Used (\d+)", getattr(r, "text", "") or "")
        if not nums:
            return
        limit, left = float(nums.group(1)), max(0.0, float(nums.group(1)) - float(nums.group(2)))
    reset = _secs(re.fullmatch(_DURATION, (h.get("x-ratelimit-reset-tokens") or "").strip())) or 60.0 * (limit - left) / max(limit, 1.0)
    _BUDGET[model] = (limit, left, max(reset, 0.1), time.time())


def _free_tokens(model: str) -> Optional[float]:
    b = _BUDGET.get(model)
    if not b:
        return None
    limit, left, reset, at = b
    gone = time.time() - at
    return limit if gone >= reset else left + (limit - left) * gone / reset


def _wait_for(model: str, need: float) -> float:
    """Seconds until the model's per-minute budget covers a request of `need` tokens (0 if it already does)."""
    b = _BUDGET.get(model)
    if not b:
        return 0.0 if need <= TPM_DEFAULT else math.inf
    limit, left, reset, _ = b
    if need > limit:
        return math.inf
    free = _free_tokens(model) or 0.0
    if free >= need:
        return 0.0
    rate = (limit - left) / reset
    return (need - free) / rate if rate > 0 else math.inf


def _chars(body: Dict[str, Any]) -> int:
    return len(json.dumps(body["messages"], ensure_ascii=False)) + (len(json.dumps(body["tools"])) if body.get("tools") else 0)


def _estimate(body: Dict[str, Any]) -> int:
    """Token count of a request as the rate limiter sees it: the prompt plus the reply budget."""
    model = body.get("model") or ""
    ratio = _RATIO.get(model) or (4.2 if model.startswith("openai/gpt-oss") else 3.6)
    return int(_chars(body) / ratio * 1.03) + int(body.get("max_tokens") or 0)


def _learn_ratio(model: str, body: Dict[str, Any], prompt_tokens: Any) -> None:
    if isinstance(prompt_tokens, int) and prompt_tokens > 200:
        seen = _chars(body) / prompt_tokens
        _RATIO[model] = round(0.6 * _RATIO[model] + 0.4 * seen, 3) if model in _RATIO else round(seen, 3)


def _too_large(model: str, body: Dict[str, Any]) -> bool:
    cap = _MAX_INPUT.get(model)
    return bool(cap and cap[1] > time.time() and _estimate({**body, "max_tokens": 0}) > cap[0] * 0.95)


def _fit(messages: List[Dict[str, Any]], fixed: int, room: float) -> None:
    """Shortens the oldest tool results until the request (with `fixed` tokens of tools and reply budget) fits one
    model's per-minute budget; a request larger than the whole budget is refused outright."""
    def fits() -> bool:
        return _estimate({"messages": messages, "max_tokens": 0}) + fixed <= room
    for cap in (1500, 700, 300):
        for m in messages:
            if fits():
                return
            if m.get("role") == "tool" and len(m.get("content") or "") > cap:
                m["content"] = m["content"][:cap] + " …(shortened)"


def _reasoning(model: str, effort: str) -> Dict[str, Any]:
    """Reasoning settings: a little thinking keeps tool choice sharp while leaving most of the budget for the answer."""
    if model.startswith("openai/gpt-oss"):
        return {"reasoning_effort": effort, "include_reasoning": False}
    if model.startswith("qwen/qwen3.8"):
        return {"reasoning_effort": "none" if effort == "none" else "low"}
    return {}


async def _complete(p: Dict[str, Any], messages: List[Dict[str, Any]], use_tools: bool = True,
                    max_tokens: int = 1200, voice: bool = False) -> Dict[str, Any]:
    errors: List[str] = []
    models = [p["model"], *p.get("backups", [])]
    if p.get("backups"):
        ids = await _available_models(p)
        if ids:
            models = [m for m in models if m in ids] or models
    tools = (([t for t in TOOLS if t["function"]["name"] in VOICE_TOOLS] if voice else TOOLS) + APP_TOOLS) if use_tools else None
    if p.get("name") == "groq":
        _fit(messages, int(len(json.dumps(tools)) / 3.6 if tools else 0) + max_tokens, TPM_DEFAULT * 0.92)

    plan = []
    for i, model in enumerate(models):
        body: Dict[str, Any] = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": max_tokens}
        if tools:
            # Voice turns send a smaller toolset: fewer tokens per call, so the per-minute budget lasts longer.
            body["tools"], body["tool_choice"] = tools, "auto"
        need = _estimate(body)
        # A model that was refused recently counts as free once its cooldown ends; one that cannot take a prompt this
        # large goes last.
        wait = max(_wait_for(model, need) if p.get("name") == "groq" else 0.0, _COOLDOWN.get(model, 0.0) - time.time(), 0.0)
        if _too_large(model, body):
            wait = math.inf
        plan.append((i, model, body, need, wait))
    # Models that can take the request within a moment go first, in the preferred order. If none can, wait for the one
    # that frees up soonest when that is a short wait; otherwise try them in order anyway, since the estimate is cautious.
    # A short wait for a free model beats a fallback answer, as long as the request still has time to finish.
    max_wait = 6.0 if voice else 20.0
    elapsed = time.time() - p.get("started", time.time())
    allowance = max(0.0, min(max_wait - p.get("waited", 0.0), TIME_BUDGET - 14 - elapsed))
    now = [x for x in plan if x[4] <= 2.0]
    later = sorted((x for x in plan if x[4] > 2.0), key=lambda x: x[4])
    if now:
        order = [(x, x[4]) for x in now] + [(x, 0.0) for x in later]
    elif later and later[0][4] <= allowance:
        order = [(later[0], later[0][4])] + [(x, 0.0) for x in sorted(later[1:], key=lambda x: x[0])]
    else:
        order = [(x, 0.0) for x in sorted(plan, key=lambda x: (x[4] == math.inf, x[0]))]

    tried: set = set()
    for (_, model, body, need, _w), pause in order:
        if pause > 0:
            await asyncio.sleep(pause)
            p["waited"] = p.get("waited", 0.0) + pause
        tried.add(model)
        extra = _reasoning(model, "low")
        r = await market.client().post(f"{p['base']}/chat/completions", json={**body, **extra},
                                       headers={"Authorization": f"Bearer {p['key']}"}, timeout=25)
        if r.status_code == 400 and extra:
            # The model does not take the reasoning settings: ask again without them.
            r = await market.client().post(f"{p['base']}/chat/completions", json=body,
                                           headers={"Authorization": f"Bearer {p['key']}"}, timeout=25)
        _note_budget(model, r)
        if r.status_code == 429:
            # Per-minute limit: a short wait usually frees it, and the preferred model gives the best answer.
            delay = _retry_after(r)
            room = min(max_wait - p.get("waited", 0.0), TIME_BUDGET - 14 - (time.time() - p.get("started", time.time())))
            if delay is not None and delay <= min(room, 8.0):
                await asyncio.sleep(delay)
                p["waited"] = p.get("waited", 0.0) + delay
                r = await market.client().post(f"{p['base']}/chat/completions", json={**body, **extra},
                                               headers={"Authorization": f"Bearer {p['key']}"}, timeout=25)
                _note_budget(model, r)
        if r.status_code == 200:
            data = r.json()
            u = data.get("usage") or {}
            _learn_ratio(model, body, u.get("prompt_tokens"))
            p.setdefault("usage", []).append({
                "model": model.split("/")[-1], "estimate": need, "prompt": u.get("prompt_tokens"),
                "cached": (u.get("prompt_tokens_details") or {}).get("cached_tokens"), "completion": u.get("completion_tokens")})
            if model != p["model"] and p["model"] not in tried:
                main = p["model"].split("/")[-1]
                pneed = next((x[3] for x in plan if x[1] == p["model"]), None)
                free = _free_tokens(p["model"])
                if pneed is None:
                    note = f"{main} rate limited for {max(0, _COOLDOWN.get(p['model'], 0) - time.time()):.0f}s more"
                else:
                    note = f"{main} low on tokens this minute" + (f" ({free:,.0f} free, needs ~{pneed:,})" if free is not None else "")
                p.setdefault("skipped", []).append(note)
            p["used_model"] = model
            msg = data["choices"][0]["message"]
            msg["_cut"] = data["choices"][0].get("finish_reason") == "length"
            return msg
        if r.status_code == 429:
            _cool(model, r)
        note = f"{model.split('/')[-1]} {r.status_code}{_limit_kind(r)}"
        errors.append(note)
        p.setdefault("skipped", []).append(note)
        if r.status_code in (401, 403):
            break
    raise RuntimeError("models busy: " + ", ".join(errors))


def _collect_titles(obj: Any, out: Dict[str, str]) -> None:
    """Remembers the title of every link a tool returned, to label bare URLs in the reply."""
    if isinstance(obj, dict):
        url = obj.get("url") or obj.get("link")
        if isinstance(url, str) and url.startswith("http") and obj.get("title"):
            src = obj.get("source")
            out[url] = f"{obj['title']}" + (f" ({src})" if src and src not in str(obj["title"]) else "")
        for v in obj.values():
            _collect_titles(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _collect_titles(v, out)


def _name_links(text: str, titles: Dict[str, str]) -> str:
    """Turns bare URLs into [title](url) links, using titles from tool results."""
    def repl(m: re.Match) -> str:
        url = m.group(0).rstrip(".,;)")
        tail = m.group(0)[len(url):]
        title = titles.get(url) or next((t for u, t in titles.items() if u.split("?")[0] == url.split("?")[0]
                                          or (len(url) > 60 and u.startswith(url))), None)
        if not title:
            return m.group(0)
        return f"[{title.replace('[', '(').replace(']', ')')}]({url}){tail}"
    return re.sub(r"(?<![(\[])https?://[^\s<>\]]+", repl, text)


def _extract_tab(text: str) -> tuple[str, Optional[str]]:
    """Removes every `TAB: <key>` line from the reply and returns the last valid key."""
    pattern = re.compile(r"^[\s*_`>]*TAB\s*:[\s*_`]*([A-Za-z]+)[\s*_`.]*$", re.MULTILINE | re.IGNORECASE)
    keys = [k for k in pattern.findall(text or "") if k in TABS]
    body = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    body = pattern.sub("", body)
    # Some models cite as 【url】; turn those into normal links.
    body = re.sub(r"【\s*(https?://[^】\s]+)[^】]*】", r"[source](\1)", body)
    body = re.sub(r"【[^】]*】", "", body)
    body = re.sub(r"(\s*\n\s*-{3,}\s*)+$", "", body.rstrip()).strip()
    return body, (keys[-1] if keys else None)


STEP_LABELS = {
    "get_quote": "Fetched live quotes", "get_stock_stats": "Analysed stock statistics", "search_symbol": "Looked up the ticker",
    "get_news": "Read and scored the latest news", "run_causal_simulation": "Ran the causal engine", "get_ipos": "Checked the IPO feed",
    "calculate": "Did the calculation", "search_web": "Searched reference and news sources", "market_overview": "Read the market overview",
    "screen_stocks": "Screened the full stock list", "technical_screen": "Ran the technical screen", "compare_stocks": "Compared the stocks", "stress_test_portfolio": "Stress-tested the portfolio",
    "get_my_portfolio": "Read your saved portfolio", "app_open_tab": "Opened a screen", "app_open_stock": "Opened the stock",
    "app_paper_order": "Sent a paper order", "app_watchlist": "Updated your watchlist", "app_run_scenario": "Ran the scenario",
    "app_set_theme": "Changed the theme", "plan_allocation": "Built an allocation plan", "review_paper_trading": "Reviewed your paper trades",
}
TIME_BUDGET = 42  # seconds; the platform allows 60 per request
MAX_STEPS = 6


def _brief(args: Dict[str, Any]) -> str:
    parts = []
    for k, v in args.items():
        if isinstance(v, list):
            v = ", ".join(str(x.get("symbol", x)) if isinstance(x, dict) else str(x) for x in v[:5])
        parts.append(f"{k}: {v}")
    return "; ".join(parts)[:120]


VOICE_PROMPT = """
VOICE MODE: the user is talking to you and hears your reply through a speaker, like a phone voice assistant.
- Act, do not describe: when the user asks you to open, show, buy, sell, add, switch or run something, call the app_ tools to do it.
- Reply like a knowledgeable friend speaking: 2 to 5 natural sentences (under 90 words) that directly answer, with the key live numbers and one useful insight or next step. Mention several items inside a sentence, never as a list. No bullet points, tables, headings, links, markdown or "Sources" section; say numbers the way people speak them ("2,546 rupees", "up 1.8 percent").
- Do not add a TAB line or a disclaimer unless you give an opinion about buying or selling real stocks; paper trades are practice and need none."""

IST = ZoneInfo("Asia/Kolkata")

# ---------------------------------------------------------------------------
# Conversation memory
# ---------------------------------------------------------------------------
HISTORY_BUDGET = {False: 7000, True: 4000}  # characters of recent turns sent word for word (text, voice)
MAX_TURNS = 12
_SOURCES = re.compile(r"\n\s*Sources and further reading:", re.I)


def _prepare_history(messages: List[Dict[str, Any]], voice: bool) -> Tuple[List[Dict[str, str]], Optional[str]]:
    """Recent turns word for word within a budget, and older turns as a short digest.

    Consecutive messages from the same side are joined, so a request typed or
    spoken in parts reaches the model as one turn."""
    turns: List[Dict[str, str]] = []
    for m in messages:
        role, content = m.get("role"), str(m.get("content") or "").strip()
        if role not in ("user", "assistant") or not content:
            continue
        if turns and turns[-1]["role"] == role:
            turns[-1]["content"] += "\n" + content
        else:
            turns.append({"role": role, "content": content})
    if not turns:
        return [], None
    budget, used = HISTORY_BUDGET[voice], 0
    recent: List[Dict[str, str]] = []
    for t in reversed(turns):
        text = t["content"]
        if t["role"] == "assistant" and any(r["role"] == "assistant" for r in recent):
            text = _SOURCES.split(text)[0]  # older answers: their source lists are long and not needed for context
        text = text[: 2000 if t["role"] == "user" else 1800]
        if recent and (used + len(text) > budget or len(recent) >= MAX_TURNS):
            break
        recent.insert(0, {"role": t["role"], "content": text})
        used += len(text)
    older = turns[: len(turns) - len(recent)]
    if not older:
        return recent, None
    lines = []
    for t in older[-10:]:
        one = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", _SOURCES.split(t["content"])[0])
        one = re.sub(r"\s+", " ", one.replace("**", "")).strip()
        lines.append(f"- {'User' if t['role'] == 'user' else 'You'}: {one[:180]}{'…' if len(one) > 180 else ''}")
    skipped = len(older) - len(lines)
    head = "Earlier in this conversation (older turns, summarised, oldest first" + (f"; {skipped} earlier turns not shown" if skipped else "") + "):\n"
    return recent, head + "\n".join(lines)


_STOP = set("""a an the is are was were be been am do does did doing done how what whats which who whom when where why can could
would will should shall may might must i me my mine we us our you your it its this that these those to of for in on at by with
about from as and or but if then than so please tell show give get find check let know any some much many more most price prices
share shares stock stocks quote quotes today todays now current currently latest news update updates trading trade doing performing
performance perform market markets up down good bad buy sell invest investing worth value rate rates right like also just very really
there here going happening happen happens spike spikes rise rises rising fall falls falling cut cuts hike hikes crash crashes impact
effect affect affects year years month months week weeks day days lakh lakhs crore crores rs rupees percent ok okay hey hi hello
no yes not meant mean sorry actually same about compare versus vs open opened""".split())
_CONTINUE = re.compile(r"^\s*(?:(?:ok(?:ay)?|and|so)[\s,]+)?(?:and|also|plus|or|now|then|what about|how about|same (?:for|with)|"
                       r"(?:no|nope|sorry|actually)?[\s,]*i meant|(?:no|nope|sorry|actually)?[\s,]*i mean|no|actually)\b[\s,:-]*", re.I)
_PRONOUN = re.compile(r"\b(?:it|its|it's|them|they|their|those|these|(?:this|that|the same|the) (?:stock|company|share|one|fund))\b", re.I)


def _entity(text: str) -> Optional[str]:
    """The name a question is about: the longest run of words that are not question or finance filler words."""
    runs: List[List[re.Match]] = []
    cur: List[re.Match] = []
    for m in re.finditer(r"[A-Za-z][A-Za-z0-9&.'\-]*", text):
        w = m.group(0).strip(".'-")
        if w.lower() in _STOP or len(w) < 2:
            if cur:
                runs.append(cur)
                cur = []
            continue
        if cur and text[cur[-1].end():m.start()].strip():
            runs.append(cur)
            cur = []
        cur.append(m)
    if cur:
        runs.append(cur)
    if not runs:
        return None
    best = max(runs, key=lambda r: (any(x.group(0)[0].isupper() for x in r), r[-1].end() - r[0].start()))
    return text[best[0].start(): best[-1].end()].strip(".'-")


def _standalone(turns: List[Dict[str, str]]) -> str:
    """Best-effort standalone form of the latest request ("and TCS?" after "How is Reliance doing?"
    becomes "How is TCS doing?"), for the rule-based fallback."""
    q = turns[-1]["content"].strip().split("\n")[-1] if turns else ""
    prev = next((t["content"].split("\n")[-1] for t in reversed(turns[:-1]) if t["role"] == "user"), None)
    if not prev or len(q.split()) > 12:
        return q
    ent = _entity(prev)
    m = _CONTINUE.match(q)
    if m and m.end() > 0:
        rest = q[m.end():].strip(" ?.!,")
        if not rest:
            return q
        if ent and _PRONOUN.search(rest):
            return _PRONOUN.sub(ent, rest, count=1)
        new = _entity(rest)
        if ent and new:
            return prev.replace(ent, new, 1)
        return f"{prev.rstrip(' ?.!')} {rest}"
    if ent and _PRONOUN.search(q):
        return _PRONOUN.sub(ent, q, count=1)
    return q


# ---------------------------------------------------------------------------
# Second opinion: a model from another family checks the draft
# ---------------------------------------------------------------------------
REVIEW_PROMPT = """You are the reviewing model in a two-model team behind the VITTIYA research agent. Another model drafted the reply below from live tool results; check it before the user sees it.

Check:
1. Context: the latest user message may follow up on, continue or correct earlier messages ("and TCS?", "compare them", "no, I meant the other one", or one request split over several messages). Does the draft answer what the user actually means in this conversation?
2. Completeness: does it answer every part of the request?
3. Accuracy: do the numbers, names and dates match the evidence? The evidence is shortened, so call a figure wrong only when the evidence clearly shows a different value for the same thing.
4. Safety: no invented links, funds or figures, and no instruction to place a real trade.
{style}

Reply with JSON only. If the draft is good, which is the usual case: {{"verdict": "ok"}}
If something above is clearly wrong or missing: {{"verdict": "revise", "issues": ["<short reason>"], "answer": "<the complete corrected reply>"}}
When revising, keep everything that was right, keep the same language, format, links and length, change only what is needed, and use only facts found in the evidence, the conversation or the draft."""

REVIEW_STYLE = {
    False: "5. Format: markdown, links and any 'Sources and further reading' list stay as in the draft.",
    True: "5. Voice: the reply is spoken aloud, so it must be 2 to 5 natural sentences, under 90 words, with no lists, markdown or links.",
}


async def reviewer_models(p: Dict[str, Any], drafter: str) -> List[str]:
    """Models that can check a draft, a different family first."""
    if os.getenv("LLM_REVIEW", "on").strip().lower() in ("off", "0", "false", "no"):
        return []
    forced = os.getenv("LLM_REVIEW_MODEL")
    if forced:
        return [forced] if forced != drafter else []
    if p.get("name") != "groq":
        return []
    ids = await _available_models(p)
    if not ids:
        return []
    pool = [m for m in REVIEWERS if m in ids and m != drafter and _ready(m)]
    return [m for m in pool if _family(m) != _family(drafter)] + [m for m in pool if _family(m) == _family(drafter)]


def _json_obj(text: str) -> Optional[Dict[str, Any]]:
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S).strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    for candidate in (text, (re.search(r"\{.*\}", text, re.S) or [None])[0]):
        if not candidate:
            continue
        try:
            v = json.loads(candidate)
            return v if isinstance(v, dict) else None
        except json.JSONDecodeError:
            continue
    return None


_URL = re.compile(r"https?://[^\s<>\])\"']+")
_NUM = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _nums(text: str) -> set:
    out = set()
    for n in _NUM.findall(text or ""):
        n = n.replace(",", "")
        if "." in n:
            n = n.rstrip("0").rstrip(".")
        if len(n.replace(".", "")) >= 2:
            out.add(n)
    return out


def _accept_revision(draft: str, revised: str, known: str, voice: bool) -> bool:
    """Guards against a reviewer that drops content or brings in links or figures from nowhere."""
    revised = (revised or "").strip()
    if len(revised) < 40 or (not voice and len(revised) < 0.35 * len(draft)):
        return False
    allowed = {u.rstrip(".,;") for u in _URL.findall(draft + "\n" + known)}
    if any(u.rstrip(".,;") not in allowed for u in _URL.findall(revised)):
        return False
    return len(_nums(revised) - _nums(draft) - _nums(known)) <= 3


def _speakable(text: str) -> str:
    text = _SOURCES.split(text)[0]
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1", text)
    text = re.sub(r"https?://\S+|[*_`#>|]", "", text)
    lines = [ln.strip(" -•\t") for ln in text.splitlines() if ln.strip(" -•\t")]
    return " ".join(lines).strip()


def _evidence_text(evidence: List[Tuple[str, Dict[str, Any], str]], limit: int) -> str:
    if not evidence:
        return ""
    per = max(500, limit // len(evidence))
    parts = [f"[{fn} {json.dumps(args, default=str)[:160]}] {res[:per]}" for fn, args, res in evidence]
    return "\n".join(parts)[:limit]


def _transcript(turns: List[Dict[str, str]], limit: int) -> str:
    lines = []
    for t in turns[:-1][-6:]:
        one = re.sub(r"\s+", " ", _SOURCES.split(t["content"])[0]).strip()
        lines.append(f"{'User' if t['role'] == 'user' else 'Assistant'}: {one[:500]}")
    return "\n".join(lines)[-limit:]


def _trim_cut(text: str) -> str:
    """A reply that hit its length budget ends mid-sentence: keep it up to the last complete line or sentence."""
    text = text.rstrip()
    floor = int(len(text) * 0.5)
    cut = max(text.rfind("\n", floor), text.rfind(". ", floor), text.rfind("|\n", floor))
    return (text[:cut + 1] if cut > 0 else text).rstrip()


async def _review(p: Dict[str, Any], reviewer: str, turns: List[Dict[str, str]], digest: Optional[str],
                  evidence: List[Tuple[str, Dict[str, Any], str]], draft: str, voice: bool, timeout: float) -> Dict[str, Any]:
    started = time.time()
    convo = (f"{digest}\n" if digest else "") + _transcript(turns, 2500)
    user = ((f"Conversation before the latest message:\n{convo}\n\n" if convo.strip() else "")
            + f"Latest user message:\n{turns[-1]['content'][:1500]}\n\n"
            + (f"Evidence from live tools (shortened):\n{_evidence_text(evidence, 3500)}\n\n" if evidence else "No tools were used for this reply.\n\n")
            + f"Draft reply:\n{draft}")
    body: Dict[str, Any] = {
        "model": reviewer, "temperature": 0.1, "max_tokens": 600 if voice else 1400, "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": REVIEW_PROMPT.format(style=REVIEW_STYLE[voice])}, {"role": "user", "content": user}]}
    if _wait_for(reviewer, _estimate(body)) > 1.0 or _too_large(reviewer, body):
        # Not enough of this model's per-minute budget left: try the next reviewer rather than delay the answer.
        return {"status": "busy", "code": 0, "seconds": 0.0}
    extra = _reasoning(reviewer, "none" if reviewer.startswith("qwen/") else "low")
    headers = {"Authorization": f"Bearer {p['key']}"}
    r = await market.client().post(f"{p['base']}/chat/completions", json={**body, **extra}, headers=headers, timeout=timeout)
    if r.status_code == 400 and extra and time.time() - started < timeout - 2:
        # The model does not take the reasoning settings: ask again without them.
        r = await market.client().post(f"{p['base']}/chat/completions", json=body, headers=headers, timeout=timeout - (time.time() - started))
    _note_budget(reviewer, r)
    if r.status_code == 200:
        _learn_ratio(reviewer, body, (r.json().get("usage") or {}).get("prompt_tokens"))
    secs = round(time.time() - started, 1)
    if r.status_code == 429:
        _cool(reviewer, r)
    if r.status_code != 200:
        return {"status": "busy" if r.status_code in (413, 429) else "unavailable", "code": r.status_code, "seconds": secs,
                "why": _limit_kind(r)}
    data = _json_obj(r.json()["choices"][0]["message"].get("content") or "")
    if not data:
        return {"status": "unavailable", "seconds": secs}
    if str(data.get("verdict", "")).lower() == "revise" and isinstance(data.get("answer"), str) and data["answer"].strip():
        issues = data.get("issues") if isinstance(data.get("issues"), list) else []
        return {"status": "revise", "answer": data["answer"], "issues": [str(i)[:140] for i in issues][:3], "seconds": secs}
    return {"status": "ok", "seconds": secs}


async def chat(messages: List[Dict[str, str]], code: Optional[str] = None, voice: bool = False) -> Dict[str, Any]:
    turns, digest = _prepare_history(messages, voice)
    if not turns or turns[-1]["role"] != "user":
        return {"reply": "Ask me anything about markets, a stock, IPOs or a macro scenario.", "tools_used": []}
    _CODE.set(code)
    actions: List[Dict[str, Any]] = []
    _ACTIONS.set(actions)
    standalone = _standalone(turns)
    p = provider()
    if not p:
        res = await fallback(standalone)
        if voice:
            res["reply"] = _voice_summary(res.get("reply") or "")
        res["actions"] = actions
        return res

    started = time.time()
    p["started"] = started
    system = SYSTEM_PROMPT + (VOICE_PROMPT if voice else
                              "\n- You can also operate the app with the app_ tools (open screens, open a stock, paper orders, watchlist, scenarios, theme) when the user asks you to do something.")
    # The system prompt and tool list stay byte-identical between requests, so the provider can reuse them from its
    # prompt cache (cached tokens do not count against the free tier's limits). Anything that changes goes after them.
    context = f"(Context from the app, not a question.) Current date and time: {datetime.now(IST):%A, %d %B %Y, %H:%M} IST."
    if any(ABOUT_PROJECT.search(t["content"]) for t in turns[-3:] if t["role"] == "user"):
        context += "\n\n" + PROJECT_BRIEF
    if digest:
        context += "\n\n" + digest
    question = turns[-1]["content"]
    history = turns
    if voice:
        # Models follow a reminder on the latest turn more reliably than one buried in the system prompt.
        history = [*turns[:-1], {"role": "user", "content": question
                                 + "\n\n(Voice reply: speak it in 2-5 natural sentences, no lists or markdown; use app_ tools for any action.)"}]
    convo: List[Dict[str, Any]] = [{"role": "system", "content": system}, {"role": "user", "content": context}, *history]
    used: List[str] = []
    steps: List[Dict[str, Any]] = []
    titles: Dict[str, str] = {}
    evidence: List[Tuple[str, Dict[str, Any], str]] = []

    async def finish(msg: Dict[str, Any]) -> Dict[str, Any]:
        text, tab = _extract_tab(_trim_cut(msg.get("content") or "") if msg.get("_cut") else msg.get("content") or "")
        text = _name_links(text, titles)
        drafter = p.get("used_model", p["model"])
        team: Dict[str, Any] = {"drafter": model_label(drafter), "reviewer": None, "verdict": None}
        # Every researched answer is checked by a second model that still has budget this minute (see _review).
        worth = len(text) >= 25 and (any(fn not in APP_TOOL_NAMES for fn in used) or len(turns) > 1)
        if worth and time.time() - started < (24 if voice else 34):
            known = "\n".join([*(t["content"] for t in turns), digest or "", *(res for _, _, res in evidence)])
            for reviewer in (await reviewer_models(p, drafter))[:3]:
                budget = min(6.0 if voice else 12.0, 52 - (time.time() - started))
                if budget < 2:
                    break
                try:
                    rv = await asyncio.wait_for(_review(p, reviewer, turns, digest, evidence, text, voice, budget), timeout=budget)
                except Exception:
                    rv = {"status": "unavailable", "seconds": round(budget, 1)}
                if rv["status"] == "busy" or rv.get("code") in (400, 404):
                    team["verdict"] = "unavailable"
                    p.setdefault("skipped", []).append(f"reviewer {reviewer.split('/')[-1]} "
                                                       + ("low on tokens" if rv.get("code") == 0 else f"{rv.get('code')}{rv.get('why', '')}"))
                    continue  # rate limited, out of budget or not served: the next reviewer may be free
                if rv["status"] == "unavailable":
                    team["verdict"] = "unavailable"
                    break
                label = model_label(reviewer)
                team.update(reviewer=label, reviewer_model=reviewer)
                detail = "no changes needed"
                if rv["status"] == "revise":
                    revised, rtab = _extract_tab(rv["answer"])
                    revised = _name_links(_speakable(revised) if voice else revised, titles)
                    if _accept_revision(text, revised, known, voice):
                        text, tab = revised, rtab or tab
                        team["verdict"] = "revised"
                        detail = "refined the answer" + (f": {rv['issues'][0]}" if rv.get("issues") else "")
                    else:
                        team["verdict"] = "kept"
                        detail = "suggested edits not needed"
                else:
                    team["verdict"] = "ok"
                steps.append({"tool": "cross_check", "label": f"Cross-checked by {label}", "detail": detail[:160], "ok": True,
                              "seconds": rv.get("seconds", 0)})
                break
        return {"reply": text, "tab": tab, "tabName": TABS.get(tab) if tab else None, "tools_used": used,
                "steps": steps, "elapsed": round(time.time() - started, 1), "team": team,
                "model": f"{p['name']}:{drafter}", "models_skipped": p.get("skipped", []), "usage": p.get("usage", []),
                "actions": actions}

    async def call(c: Dict[str, Any]):
        fn = c["function"]["name"]
        try:
            args = json.loads(c["function"].get("arguments") or "{}")
        except json.JSONDecodeError:
            args = {}
        t = time.time()
        try:
            result = await asyncio.wait_for(run_tool(fn, args), timeout=15)
        except asyncio.TimeoutError:
            result = {"error": f"{fn} timed out"}
        ok = not (isinstance(result, dict) and result.get("error"))
        return c, fn, args, result, ok, round(time.time() - t, 1)

    nudged = False
    try:
        for _ in range(MAX_STEPS):
            if time.time() - started > TIME_BUDGET:
                break
            msg = await _complete(p, convo, max_tokens=500 if voice else 1200, voice=voice)
            calls = (msg.get("tool_calls") or [])[:5]
            if not calls and not actions and not nudged and ACTION_ASK.search(question) \
                    and ACTION_CLAIM.search(msg.get("content") or ""):
                # The model said it did something on screen without calling a tool: make it actually do it.
                nudged = True
                convo.append({"role": "assistant", "content": msg.get("content") or ""})
                convo.append({"role": "user", "content": "You have not called any app_ tool yet, so nothing happened on screen. "
                                                         "Call the app_ tools now to do what I asked, then confirm briefly."})
                continue
            if not calls:
                return await finish(msg)
            convo.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for c, fn, args, result, ok, secs in await asyncio.gather(*(call(c) for c in calls)):
                used.append(fn)
                steps.append({"tool": fn, "label": STEP_LABELS.get(fn, fn), "detail": _brief(args), "ok": ok, "seconds": secs})
                _collect_titles(result, titles)
                payload = json.dumps(result, default=str)
                evidence.append((fn, args, payload))
                # Parallel results share one budget, so a round of five calls stays within a model's per-minute limit.
                convo.append({"role": "tool", "tool_call_id": c["id"], "content": payload[:max(1200, 6000 // len(calls))]})
        convo.append({"role": "user", "content": "Time is up for research. Write the best answer now from what you have."})
        return await finish(await _complete(p, convo, use_tools=False, max_tokens=500 if voice else 1200))
    except Exception as e:
        res = await fallback(standalone)
        if voice:
            res["reply"] = _voice_summary(res.get("reply") or "")
        res["steps"] = steps
        res["notice"] = f"Language model busy ({str(e)[:80]}); answered from live tools."
        res["actions"] = actions
        return res


# ---------------------------------------------------------------------------
# Deterministic fallback (no API key): same live tools, rule-based routing
# ---------------------------------------------------------------------------
def _voice_summary(text: str) -> str:
    """Short spoken version of a fallback answer: first lines only, no links or markdown."""
    text = text.split("Sources and further reading:")[0]
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1", text)
    text = re.sub(r"\s*\([^)]*(neutral|positive|negative|sentiment)[^)]*\)", "", text)
    text = text.replace(" · ", ", ").replace("Recent headlines:", "In the news:")
    text = re.sub(r"https?://\S+|[*_`#]", "", text)
    lines = [ln.strip(" -•").rstrip(":.") for ln in text.splitlines() if ln.strip(" -•")][:6]
    text = ""
    for i, ln in enumerate(lines):
        text += ln + (": " if ln == "In the news" else ". " if i < len(lines) - 1 else "")
    text = re.sub(r"\s*\(([A-Z0-9&-]+), [^)]*\)", "", text)  # drop "(SYMBOL, industry)" asides when spoken
    if len(text) > 480:
        cut = text.rfind(". ", 0, 480)
        text = text[: cut + 1 if cut > 200 else 480]
    return text


def _money(v: Optional[float], ccy: str = "INR") -> str:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return "—"
    sym = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥"}.get(ccy, "")
    return f"{sym}{v:,.2f}"


async def fallback(q: str) -> Dict[str, Any]:
    ql = q.lower()
    used: List[str] = []

    # 1. calculators
    nums = [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*\.?\d*", ql)]
    if re.search(r"\bsip\b|\bemi\b|lumpsum|compound", ql) and nums:
        kind = "emi" if "emi" in ql else "lumpsum" if "lumpsum" in ql else "sip"
        amount = max(nums)
        # Read the rate and the term from their units ("9%", "20 years") before guessing from the bare numbers.
        pct = re.search(r"(\d+(?:\.\d+)?)\s*(?:%|percent|pc\b)", ql)
        yrs = re.search(r"(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y\b)", ql)
        rate = float(pct.group(1)) if pct else None
        years = float(yrs.group(1)) if yrs else None
        if years is None:
            years = next((n for n in nums if 0 < n <= 40 and n not in (amount, rate)), 10)
        if rate is None:
            rate = next((n for n in nums if 1 <= n <= 30 and n not in (amount, years)), 12 if kind != "emi" else 9)
        r = calculate(kind, amount, years, rate)
        used.append("calculate")
        if kind == "emi":
            text = f"EMI on ₹{amount:,.0f} at {rate}% for {years:g} years: **₹{r['emi']:,}/month**, total interest ₹{r['total_interest']:,}.\n{r['formula']}"
        else:
            text = (f"{'Monthly SIP' if kind == 'sip' else 'Lumpsum'} of ₹{amount:,.0f} at {rate}% for {years:g} years → "
                    f"**₹{r['future_value']:,}** (invested ₹{r['invested']:,}, gains ₹{r['gains']:,}).\n{r['formula']}")
        return {"reply": text, "tab": "calcHub", "tabName": TABS["calcHub"], "tools_used": used}

    # 2. IPOs
    if re.search(r"\bipo|gmp|listing", ql):
        data = await run_tool("get_ipos", {"status": "open" if "open" in ql or "current" in ql else "all"})
        used.append("get_ipos")
        items = data.get("items", [])[:6]
        lines = [f"- **{i['companyName']}** ({i['category']}, {i['status']}) · {i.get('priceBand') or '—'} · GMP {i.get('gmp') or 'n/a'}"
                 for i in items]
        if data.get("source") != "live":
            return {"reply": data.get("notice") or "Live IPO data is unavailable right now.",
                    "tab": "ipos", "tabName": TABS["ipos"], "tools_used": used}
        return {"reply": "IPOs from the live feed (IPO Guru):\n" + ("\n".join(lines) or "No IPOs found."),
                "tab": "ipos", "tabName": TABS["ipos"], "tools_used": used}

    # 3. Scenario / causal
    if causal.parse_triggers(ql) and re.search(r"what if|impact|affect|(would|will|could) happen|happens? (to|if)|scenario|shock|spike|cut|hike|crash|war\b", ql) and not re.search(r"happening|latest|news|update", ql):
        r = await run_tool("run_causal_simulation", {"scenario": q})
        used.append("run_causal_simulation")
        if "summary" in r:
            w = ", ".join(f"{l.split(' (')[0]} (+{v:.2f})" for l, v in r["winners"][:3]) or "none"
            lo = ", ".join(f"{l.split(' (')[0]} ({v:.2f})" for l, v in r["losers"][:3]) or "none"
            s = r["scores"]
            return {"reply": f"{r['summary']}\n\n- Likely winners: {w}\n- Most exposed: {lo}\n"
                             f"- Impact {s['impact']}/100 · Risk {s['risk']}/100 · Opportunity {s['opportunity']}/100 · Confidence {int(s['confidence'] * 100)}%",
                    "tab": "causal", "tabName": TABS["causal"], "tools_used": used}

    # 4. Questions about the project itself
    if re.search(r"vittiya|this (project|app|website|terminal)|your (team|project)|who (built|made|created|developed)", ql):
        brief = PROJECT_BRIEF.split("\n", 1)[1]
        return {"reply": brief, "tab": None, "tabName": None, "tools_used": used}

    # 4b. Technical screens ("oversold stocks", "breakouts today", "52 week high")
    tech = [("rsi_oversold", r"oversold"), ("rsi_overbought", r"overbought"), ("breakout_20d", r"breakout"),
            ("breakdown_20d", r"breakdown"), ("high_52w", r"52.?w(ee)?k.{0,6}high"), ("low_52w", r"52.?w(ee)?k.{0,6}low"),
            ("volume_shockers", r"volume (shock|spike|surge)|unusual volume"), ("golden_cross", r"golden cross"),
            ("death_cross", r"death cross"), ("macd_bull", r"macd.{0,20}(above|bull)"), ("macd_bear", r"macd.{0,20}(below|bear)")]
    hit = next((k for k, pat in tech if re.search(pat, ql)), None)
    if hit:
        res = await screens.run(hit, 8)
        used.append("technical_screen")
        lines = [f"- **{x['name']}** ({x['symbol']}): ₹{x['price']:,.2f}, {x['change_pct']:+.2f}%, RSI {x['rsi']}" for x in res["stocks"]]
        body = "\n".join(lines) if lines else "No stocks match this screen right now."
        return {"reply": f"**{res['screen']}**: {res['rule']} {res['matches']} matches in {res['universe']}:\n{body}\n\n"
                         "Technical signals describe price behaviour, not value. This is educational analysis, not investment advice.",
                "tab": "screens", "tabName": TABS["screens"], "tools_used": used}

    # 5. Stock ideas ("suggest 5 stocks", "best stocks to buy"): liquid index leaders across sectors, live
    if re.search(r"\b(suggest|recommend|best|top|good|which|some|ideas?|pick|picks)\b", ql) and re.search(r"\b(stocks?|shares?|companies|equities)\b", ql):
        n = next((int(x) for x in re.findall(r"\b(\d{1,2})\b", ql) if 1 <= int(x) <= 10), 5)
        try:
            ex = await allocation_examples()
            used.append("screen_stocks")
            picks = (ex.get("large_cap_examples_from_nifty_50") or []) + (ex.get("mid_cap_examples_from_nifty_midcap_150") or [])
            picks = picks[:n]
        except Exception:
            picks = []
        if picks:
            lines = [f"- **{x['name']}** ({x['symbol']}, {x.get('industry') or 'NSE'}): {_money(x.get('close'))}"
                     + (f", {x['change_pct']:+.2f}% on {ex.get('session_date')}" if x.get("change_pct") is not None else "") for x in picks]
            return {"reply": f"Here are {len(picks)} actively traded index stocks from different sectors, from the latest NSE session. "
                             "They are a starting list for research, chosen by trading activity and sector spread, not a recommendation:\n"
                             + "\n".join(lines) + "\n\nOpen any of them for charts, returns and news, and check valuation and your own risk profile first. "
                             "This is educational analysis, not investment advice.",
                    "tab": "allStocks", "tabName": TABS["allStocks"], "tools_used": used}

    # 6. Stock / index quote: only when the question is about a stock or names a ticker
    stockish = re.search(r"price|share|stock|ticker|trading at|buy|sell|invest|nse|bse|nifty|sensex|quote|52.?week|returns?\b|\bdoing\b|perform|how('s| is| are)|up or down|market cap|valuation", ql)
    tickers = re.findall(r"\b[A-Z][A-Z&\-]{2,14}\b", q)
    stop = {"what", "whats", "is", "the", "of", "for", "about", "price", "prices", "share", "shares", "stock", "stocks",
            "today", "now", "how", "doing", "tell", "me", "show", "a", "an", "on", "quote", "current", "latest",
            "good", "buy", "should", "i", "it", "rate", "value", "please", "trading", "at", "and", "in", "to", "with",
            "are", "s", "performing", "performance", "up", "down", "or", "market", "cap", "valuation", "this", "week", "year"}

    async def _none():
        return
        yield

    async def _lookups():
        for c in re.findall(r"\b[A-Z][A-Z&\-]{2,14}\b", q):
            yield c
        words = [w for w in re.findall(r"[a-z&]+", ql) if w not in stop]
        if words:
            used.append("search_symbol")
            for attempt in dict.fromkeys(a for a in [" ".join(words)] + sorted(set(words), key=len, reverse=True) if len(a) >= 3):
                try:
                    found = await market.search(attempt)
                except Exception:
                    found = []
                if found:
                    yield found[0]["symbol"]
                    return

    async for lookup in (_lookups() if (stockish or tickers) else _none()):
        try:
            d = await market.stock_detail(lookup)
        except Exception:
            continue
        if not d.get("price"):
            continue
        used.append("get_stock_stats")
        ccy = d.get("currency", "INR")
        perf = d.get("performance") or {}
        perf_txt = ", ".join(f"{k} {v:+.1f}%" for k, v in perf.items())
        try:
            headlines = (await news.search(d.get("short_name") or d.get("name") or lookup, 3))["items"]
            used.append("get_news")
        except Exception:
            headlines = []
        hl = "\n".join(f"- {h['title']} ({h['source']}, sentiment {h['sentimentScore']:+d})" for h in headlines)
        text = (f"**{d.get('name')}** ({lookup}) is at **{_money(d.get('price'), ccy)}** ({d.get('change_pct_str', '')}) · market {d.get('market_state')}.\n"
                f"Day range {_money(d.get('day_low'), ccy)} – {_money(d.get('day_high'), ccy)}, 52-week {_money(d.get('low_52w'), ccy)} – {_money(d.get('high_52w'), ccy)}.\n"
                f"Returns: {perf_txt or 'n/a'}. Annualised volatility {d.get('volatility_1y') or 'n/a'}%.\n"
                + (f"\nRecent headlines:\n{hl}\n" if hl else "")
                + "\nThis is educational analysis, not investment advice.")
        return {"reply": text, "tab": "stockDetail", "tabName": TABS["stockDetail"], "symbol": lookup, "tools_used": used}

    # 6. News
    if re.search(r"news|headline|happening|latest|update|market today|sentiment", ql):
        topic = re.sub(r"\b(what|whats|is|are|the|latest|news|headlines?|happening|with|about|on|in|today|update|updates|any|tell|me|give|show|sources?|links?|please|and)\b", " ", ql)
        topic = " ".join(re.sub(r"[^a-z0-9&\- ]", " ", topic).split())
        res = await (news.search(topic, 6) if len(topic) >= 3 else news.latest(limit=6))
        used.append("get_news")
        lines = [f"- [{i['title']}]({i['link']}) ({i['source']}, {i['sentimentLabel'].lower()})" for i in res["items"][:6] if i.get("link")]
        if lines:
            head = f"Latest on **{topic}**:" if len(topic) >= 3 else f"Market mood score {res.get('market_mood', 0):+.0f}. Latest:"
            return {"reply": head + "\n" + "\n".join(lines), "tab": "news", "tabName": TABS["news"], "tools_used": used}

    # 7. Anything else: reference summary and recent articles with links
    r = await search_web(q)
    used.append("search_web")
    enc, arts = r.get("encyclopedia") or [], r.get("news") or []
    # Keep a reference article only when its title shares a real word with the question.
    qwords = {w for w in re.findall(r"[a-z]{4,}", ql)} - {"what", "which", "tell", "about", "suggest", "please", "explain", "does", "with", "that", "this", "have"}
    need = min(2, len(qwords))
    enc = [e for e in enc if len(qwords & set(re.findall(r"[a-z]{4,}", ((e.get("title") or "") + " " + (e.get("summary") or "")[:300]).lower()))) >= need]
    if not enc and not arts:
        return {"reply": "I could not find sources for that right now. Try rephrasing, or ask about a stock, IPO, scenario or calculation.",
                "tools_used": used}
    parts = []
    if enc:
        parts.append(f"**{enc[0]['title']}**: {enc[0]['summary']}")
    links = [f"- [{e['title']}]({e['url']}) (Wikipedia)" for e in enc[:2]]
    links += [f"- [{a['title']}]({a['url']}) ({a['source']})" for a in arts[:3] if a.get("url")]
    if links:
        parts.append("Sources and further reading:\n" + "\n".join(links))
    return {"reply": "\n\n".join(parts), "tools_used": used}
