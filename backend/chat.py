"""Financial assistant: LLM with tool calling over live data.

Any OpenAI-compatible chat-completions endpoint works. Configure one of:
  GROQ_API_KEY    (free tier; default model openai/gpt-oss-120b)
  LLM_BASE_URL + LLM_API_KEY (+ LLM_MODEL) for any other compatible provider.

Without a key the assistant still answers from the same tools using a
deterministic router, so quotes, news, IPOs and simulations stay live.
"""

from __future__ import annotations

import json
import math
import os
import re
import time
from typing import Any, Dict, List, Optional

import causal
import ipo
import market
import news

TABS = {
    "masterDashboard": "Master Dashboard", "brain": "AI Causal Brain", "dashboard": "Explore Stocks",
    "stockDetail": "Stock Detail", "calcHub": "Calculators Hub", "causal": "Causal DAG Visualizer",
    "ipos": "IPOs Hub", "news": "Sector News", "commodities": "Commodities", "currency": "FX & Currency",
    "heatmap": "Global Risk Heatmap", "supply": "Supply Chain", "portfolio": "Portfolio Stress", "chat": "AI Assistant",
}

PROJECT_BRIEF = """About VITTIYA (answer questions about the project from this):
- VITTIYA is an economic intelligence terminal for Indian and global markets, built as a B.Tech CSE (Full Stack Development) major project.
- Team: Anirudh Bhatt (system architect, causal graph engine), Himanshu Kadyan (full stack and market data), Ishita Pradhan (UI/UX and design system), Pranav Rai (data analytics and risk modelling). Mentor: Dr. Adeeb Mansoor Ansari.
- Modules: Dashboard, Explore Stocks, Stock detail (charts 1D-5Y, SMA/RSI, SIP planner), News Radar (live feeds, sentiment, 1st/2nd/3rd-order effects), Causal DAG (type a scenario, see sector and stock impacts), Causal Brain (today's headlines run through the engine), IPOs (live IPO and GMP data from IPO Guru), Commodities, FX & Currency, Global Markets Map, Supply Chain, Portfolio Stress Test, My History (activity saved to Postgres under a private sync code), Calculators (SIP, FD, SWP, tax, PPF, EPF, EMI, GST, XIRR and more) and this Assistant.
- Stack: React 19 + TypeScript + Vite + Tailwind frontend; FastAPI (Python) backend; Yahoo Finance for quotes and candles; RSS feeds (Economic Times, Moneycontrol, Mint, NDTV Profit, Google News) for news; Neon Postgres for user data; deployed free on Vercel at https://vittiya.vercel.app.
- Causal engine: triggers are parsed from text, shocks propagate through a weighted graph in topological order with elasticities, lags and 0.85 damping per hop; sector score = 100 x tanh(x/3); confidence starts at 0.92^hops and moves +/-0.04 when live prices confirm or contradict."""

SYSTEM_PROMPT = """You are VITTIYA Assistant, the built-in assistant of the VITTIYA market intelligence terminal (India-first, also global markets).
You help with anything the user asks: markets, stocks, IPOs, economics, personal finance, current affairs, general knowledge, studies, coding, and the VITTIYA project itself.
Rules:
- For prices, IPOs, scenarios or arithmetic, always call the tools. Never invent numbers; if a tool fails, say the data is unavailable.
- For current events or facts that may have changed, call get_news and/or search_web before answering. For stable general knowledge you may answer directly, and call search_web when a source would help.
- Quote prices with the right currency symbol (₹ for INR, $ for USD) and mention whether the market is OPEN or CLOSED.
- Keep answers clear and concise: short paragraphs or bullets, about 220 words unless the user asks for depth.
- Format with short paragraphs, bullet lists, **bold** and links written as [title](url) only. Never use tables or headings.
- When tools returned links, end with a line "Sources and further reading:" followed by 2-4 bullet links, using only URLs that appeared in tool results. Never make up a URL.
- Only state facts that appear in tool results or that are well established. Do not add figures, dates or names you are unsure of.
- GMP means grey market premium: an unofficial pre-listing indicator, not a guarantee.
- For "should I buy" questions give balanced, educational analysis (trend, valuation context, risks) and remind that this is not investment advice. Never tell the user to place a trade.
- When a part of the app helps, end with one line: `TAB: <tabKey>` using one of: """ + ", ".join(TABS) + """.

""" + PROJECT_BRIEF + """

Today's market context comes only from tools."""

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


async def run_tool(name: str, args: Dict[str, Any]) -> Any:
    try:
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
            return out
        if name == "get_stock_stats":
            d = await market.stock_detail(args["symbol"])
            return {k: d.get(k) for k in ("symbol", "name", "currency", "exchange", "price", "prev_close", "change_pct_str",
                                          "day_high", "day_low", "high_52w", "low_52w", "performance", "volatility_1y",
                                          "avg_volume_50d", "market_state", "dividends")}
        if name == "search_symbol":
            return (await market.search(args["query"]))[:5]
        if name == "get_news":
            q = (args.get("query") or "").strip()
            res = await (news.search(q, 6) if q else news.latest(limit=8))
            return [{k: i.get(k) for k in ("title", "link", "source", "published", "sentimentScore", "sentimentLabel",
                                           "category", "firstOrder", "secondOrder", "affectedSectors")} for i in res["items"][:8]]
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
GROQ_BACKUPS = ["meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b", "qwen/qwen3-32b",
                "llama-3.3-70b-versatile", "llama-3.1-8b-instant"]
_available: Dict[str, Any] = {"at": 0.0, "ids": None}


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


async def _complete(p: Dict[str, Any], messages: List[Dict[str, Any]], use_tools: bool = True) -> Dict[str, Any]:
    errors: List[str] = []
    models = [p["model"], *p.get("backups", [])]
    if p.get("backups"):
        ids = await _available_models(p)
        if ids:
            models = [m for m in models if m in ids] or models
    for model in models:
        body: Dict[str, Any] = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": 1400}
        if use_tools:
            body["tools"] = TOOLS
            body["tool_choice"] = "auto"
        r = await market.client().post(f"{p['base']}/chat/completions", json=body,
                                       headers={"Authorization": f"Bearer {p['key']}"}, timeout=40)
        if r.status_code == 200:
            p["used_model"] = model
            return r.json()["choices"][0]["message"]
        errors.append(f"{model.split('/')[-1]} {r.status_code}")
        if r.status_code in (400, 401, 403):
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
    pattern = re.compile(r"^\s*`?TAB:\s*`?([A-Za-z]+)`?\s*$", re.MULTILINE)
    keys = [k for k in pattern.findall(text or "") if k in TABS]
    body = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    body = pattern.sub("", body)
    # Some models cite as 【url】; turn those into normal links.
    body = re.sub(r"【\s*(https?://[^】\s]+)[^】]*】", r"[source](\1)", body)
    body = re.sub(r"【[^】]*】", "", body)
    body = re.sub(r"(\s*\n\s*-{3,}\s*)+$", "", body.rstrip()).strip()
    return body, (keys[-1] if keys else None)


async def chat(messages: List[Dict[str, str]]) -> Dict[str, Any]:
    history = [{"role": m["role"], "content": str(m["content"])[:4000]}
               for m in messages[-12:] if m.get("role") in ("user", "assistant") and m.get("content")]
    if not history or history[-1]["role"] != "user":
        return {"reply": "Ask me anything about markets, a stock, IPOs or a macro scenario.", "tools_used": []}
    p = provider()
    if not p:
        return await fallback(history[-1]["content"])

    convo: List[Dict[str, Any]] = [{"role": "system", "content": SYSTEM_PROMPT}, *history]
    used: List[str] = []
    titles: Dict[str, str] = {}
    try:
        for _ in range(5):
            msg = await _complete(p, convo)
            calls = msg.get("tool_calls") or []
            if not calls:
                text, tab = _extract_tab(msg.get("content") or "")
                text = _name_links(text, titles)
                return {"reply": text, "tab": tab, "tabName": TABS.get(tab) if tab else None,
                        "tools_used": used, "model": f"{p['name']}:{p.get('used_model', p['model'])}"}
            convo.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for c in calls[:4]:
                fn = c["function"]["name"]
                try:
                    args = json.loads(c["function"].get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = {}
                used.append(fn)
                result = await run_tool(fn, args)
                _collect_titles(result, titles)
                convo.append({"role": "tool", "tool_call_id": c["id"], "content": json.dumps(result, default=str)[:4500]})
        msg = await _complete(p, convo, use_tools=False)
        text, tab = _extract_tab(msg.get("content") or "")
        text = _name_links(text, titles)
        return {"reply": text, "tab": tab, "tabName": TABS.get(tab) if tab else None, "tools_used": used,
                "model": f"{p['name']}:{p.get('used_model', p['model'])}"}
    except Exception as e:
        res = await fallback(history[-1]["content"])
        res["notice"] = f"Language model unavailable ({str(e)[:80]}); answered from live tools."
        return res


# ---------------------------------------------------------------------------
# Deterministic fallback (no API key): same live tools, rule-based routing
# ---------------------------------------------------------------------------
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
        years = next((n for n in nums if 0 < n <= 40 and n != amount), 10)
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

    # 5. Stock / index quote: only when the question is about a stock or names a ticker
    stockish = re.search(r"price|share|stock|ticker|trading at|buy|sell|invest|nse|bse|nifty|sensex|quote|52.?week|returns?\b", ql)
    tickers = re.findall(r"\b[A-Z][A-Z&\-]{2,14}\b", q)
    stop = {"what", "whats", "is", "the", "of", "for", "about", "price", "prices", "share", "shares", "stock", "stocks",
            "today", "now", "how", "doing", "tell", "me", "show", "a", "an", "on", "quote", "current", "latest",
            "good", "buy", "should", "i", "it", "rate", "value", "please", "trading", "at", "and", "in", "to", "with"}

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
