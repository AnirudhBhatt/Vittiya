"""VITTIYA API: market data gateway, news analysis, causal simulation and assistant."""

from __future__ import annotations

import asyncio
import os
import time
from types import SimpleNamespace
from collections import defaultdict, deque
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field

import causal
import heatmap as stock_heatmap
import chat as assistant
import ipo
import market
import news
import paper
import screens
import store
import universe
import voice
from symbols import COMMODITIES, COUNTRY_INDICES, FX_PAIRS, NIFTY50, TICKER_STRIP

app = FastAPI(title="VITTIYA API", version="2.0.0",
              description="Live market data, news intelligence and causal risk engine for the VITTIYA terminal.")

_origins = [o.strip() for o in os.getenv(
    "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_origin_regex=os.getenv("ALLOWED_ORIGIN_REGEX") or None,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type"],
)
app.add_middleware(GZipMiddleware, minimum_size=1024)


# ---------------------------------------------------------------------------
# Shared CDN caching. On Vercel the edge caches GET responses for a short time,
# which keeps upstream sources within their rate limits without serving old data.
# ---------------------------------------------------------------------------
_CDN_TTL = [
    ("/api/ipos", 21600),
    ("/api/universe", 600),
    ("/api/heatmap/stocks", 45),
    ("/api/heatmap/world", 45),
    ("/api/screens", 600),
    ("/api/news", 120),
    ("/api/causal/live", 120),
    ("/api/search", 600),
    ("/api/candles/", 30),
    ("/api/stock/", 30),
]
_CDN_DEFAULT = 15
_NO_CDN = ("/api/state/", "/api/paper/", "/api/voice/", "/api/history/", "/api/health", "/api/chat", "/api/simulate", "/api/portfolio/")


@app.middleware("http")
async def cdn_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if "cache-control" in response.headers:
        return response
    if request.method == "GET" and response.status_code == 200 and not path.startswith(_NO_CDN):
        ttl = next((t for prefix, t in _CDN_TTL if path.startswith(prefix)), _CDN_DEFAULT)
        # The IPO API allows 10 calls a day, so its edge copy may be served stale for a day while it refreshes.
        swr = 86400 if path.startswith("/api/ipos") else min(ttl, 60)
        response.headers["Cache-Control"] = f"public, max-age=0, s-maxage={ttl}, stale-while-revalidate={swr}"
    else:
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# ---------------------------------------------------------------------------
# Simple per-IP rate limiter for the expensive endpoints
# ---------------------------------------------------------------------------
_hits: Dict[str, deque] = defaultdict(deque)


def _limit(request: Request, bucket: str, per_minute: int) -> None:
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    q = _hits[f"{bucket}:{ip}"]
    now = time.time()
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= per_minute:
        raise HTTPException(429, "Too many requests, please slow down.")
    q.append(now)


async def _safe(coro, what: str):
    try:
        return await coro
    except market.UpstreamError as e:
        raise HTTPException(502, f"{what} unavailable from upstream: {e}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"{what} failed: {e}")


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------
@app.get("/api/health")
async def health():
    p = assistant.provider()
    reviewers = await assistant.reviewer_models(p, p["model"]) if p else []
    return {
        "status": "ok",
        "time": int(time.time()),
        "llm": f"{p['name']}:{p['model']}" if p else None,
        "reviewer": f"{p['name']}:{reviewers[0]}" if reviewers else None,
        "ipo_feed": "live" if os.getenv("IPOGURU_API_KEY") else "not_connected",
        "state_store": store.backend_name(),
    }


# ---------------------------------------------------------------------------
# Market data
# ---------------------------------------------------------------------------
@app.get("/api/quotes")
async def get_quotes(symbols: str = Query(..., description="Comma separated symbols")):
    syms = [s for s in symbols.split(",") if s.strip()][:60]
    return await _safe(market.quotes(syms), "Quotes")


@app.get("/api/ticker-strip")
async def ticker_strip():
    data = await _safe(market.quotes([t["yf"] for t in TICKER_STRIP], ttl=20), "Ticker strip")
    items = []
    for t in TICKER_STRIP:
        q = data["quotes"].get(t["yf"])
        if q:
            items.append({**t, **q})
    venues = {}
    for v in ("NSE", "NYSE", "LSE", "TSE"):
        venues[v] = market.is_session_open(v)
    return {"items": items, "venues": venues, "stale": data["stale"], "as_of": data["as_of"]}


@app.get("/api/stock/{symbol}")
async def stock(symbol: str):
    return await _safe(market.stock_detail(symbol), f"Quote for {symbol}")


@app.get("/api/candles/{symbol}")
async def get_candles(symbol: str, tf: str = "1D"):
    return await _safe(market.candles(symbol, tf), f"Candles for {symbol}")


@app.get("/api/search")
async def search(q: str = Query(..., min_length=1, max_length=60)):
    try:
        return {"results": await market.search(q)}
    except Exception:
        return {"results": [], "error": "Search temporarily unavailable"}


@app.get("/api/markets/overview")
async def overview():
    syms = [f"{s['s']}.NS" for s in NIFTY50]
    idx = ["^NSEI", "^BSESN", "^NSEBANK", "NIFTY_MID_SELECT.NS", "^CNXIT", "^INDIAVIX"]
    data = await _safe(market.quotes(syms + idx, ttl=60), "Market overview")
    q = data["quotes"]
    stocks = []
    for s in NIFTY50:
        item = q.get(f"{s['s']}.NS")
        if item:
            stocks.append({**item, "symbol": s["s"], "name": s["n"], "sector": s["sec"]})
    by_pct = sorted(stocks, key=lambda x: x["change_pct"], reverse=True)
    sectors: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for st in stocks:
        sectors[st["sector"]].append(st)
    sector_rows = []
    for name, lst in sectors.items():
        avg = sum(x["change_pct"] for x in lst) / len(lst)
        top = max(lst, key=lambda x: x["change_pct"])
        sector_rows.append({"name": name, "count": len(lst), "change_pct": round(avg, 2),
                            "top": {"symbol": top["symbol"], "change_pct": top["change_pct"]}})
    sector_rows.sort(key=lambda x: -x["change_pct"])
    adv = sum(1 for s in stocks if s["change_pct"] > 0)
    labels = {"^NSEI": "NIFTY 50", "^BSESN": "SENSEX", "^NSEBANK": "BANK NIFTY",
              "NIFTY_MID_SELECT.NS": "MIDCAP SELECT", "^CNXIT": "NIFTY IT", "^INDIAVIX": "INDIA VIX"}
    return {
        "indices": [{"label": labels[i], **q[i]} for i in idx if i in q],
        "stocks": by_pct,
        "gainers": by_pct[:6],
        "losers": list(reversed(by_pct[-6:])),
        "movers": sorted(stocks, key=lambda x: abs(x["change_pct"]), reverse=True)[:6],
        "sectors": sector_rows,
        "breadth": {"advances": adv, "declines": len(stocks) - adv, "total": len(stocks)},
        "stale": data["stale"],
        "as_of": data["as_of"],
    }


@app.get("/api/commodities")
async def commodities():
    data = await _safe(market.quotes([c["yf"] for c in COMMODITIES], ttl=60), "Commodities")
    out = []
    for c in COMMODITIES:
        q = data["quotes"].get(c["yf"])
        if q:
            closes = q.get("sparkline") or []
            out.append({**c, **q, "range_low": min(closes) if closes else None, "range_high": max(closes) if closes else None})
    return {"items": out, "stale": data["stale"], "as_of": data["as_of"]}


@app.get("/api/fx")
async def fx():
    data = await _safe(market.quotes([p["yf"] for p in FX_PAIRS], ttl=60), "FX rates")
    out = [{**p, **data["quotes"][p["yf"]]} for p in FX_PAIRS if p["yf"] in data["quotes"]]
    return {"items": out, "base": "INR", "stale": data["stale"], "as_of": data["as_of"]}


@app.get("/api/heatmap")
async def heatmap():
    data = await _safe(market.quotes(list(COUNTRY_INDICES.values()), ttl=120), "Country indices")
    out = {}
    for cc, sym in COUNTRY_INDICES.items():
        q = data["quotes"].get(sym)
        if q:
            out[cc] = {"symbol": sym, "price": q["price"], "change_pct": q["change_pct"],
                       "change_pct_str": q["change_pct_str"], "market_state": q["market_state"], "stale": q.get("stale")}
    return {"countries": out, "as_of": data["as_of"]}


@app.get("/api/heatmap/stocks")
async def heatmap_stocks(index: str = "nifty50"):
    """Index constituents grouped by sector with live moves, for the stock heatmap."""
    return await _safe(stock_heatmap.stocks(index), "Stock heatmap")


@app.get("/api/heatmap/world")
async def heatmap_world():
    """Benchmark indices worldwide grouped by region with live moves, for the world treemap."""
    return await _safe(stock_heatmap.world(), "World heatmap")


@app.get("/api/screens")
async def technical_screens():
    """Technical screens (RSI, MACD, breakouts, 52-week extremes, volume) over Nifty 50, Next 50 and Midcap 150."""
    return await _safe(screens.scan(), "Technical screens")


# ---------------------------------------------------------------------------
# News
# ---------------------------------------------------------------------------
@app.get("/api/news")
async def get_news(category: str = "ALL", scope: str = "ALL", limit: int = Query(60, le=120)):
    return await _safe(news.latest(category, scope, limit), "News")


@app.get("/api/news/search")
async def news_search(q: str = Query(..., min_length=2, max_length=80), limit: int = Query(12, le=30)):
    return await news.search(q, limit)


# ---------------------------------------------------------------------------
# IPOs
# ---------------------------------------------------------------------------
@app.get("/api/universe")
async def get_universe(q: str = "", market: str = "india", exchange: str = "all", industry: str = "",
                       sort: str = "turnover", order: str = "desc", page: int = 1, size: int = 50, board: str = "all"):
    """Every listed stock on NSE, BSE and the US exchanges with the latest session's prices."""
    return await _safe(universe.listing(q, market, exchange, industry, sort, order, page, size, board), "Stock list")


@app.get("/api/ipos")
async def ipos(response: Response):
    data = await ipo.list_ipos()
    if data.get("source") != "live" or data.get("stale"):
        response.headers["Cache-Control"] = "no-store"
    return data


# ---------------------------------------------------------------------------
# Causal engine
# ---------------------------------------------------------------------------
class Shock(BaseModel):
    node: str
    direction: float = Field(1.0, ge=-1, le=1)
    magnitude: float = Field(1.0, ge=0.1, le=3)


class SimRequest(BaseModel):
    query: str = Field("", max_length=300)
    shocks: Optional[List[Shock]] = None


async def _live_anchor_quotes() -> Dict[str, Any]:
    try:
        return (await market.quotes(causal.live_symbols(), ttl=60))["quotes"]
    except Exception:
        return {}


@app.post("/api/simulate")
async def simulate(req: SimRequest):
    shocks = [s.model_dump() for s in req.shocks if s.node in causal.NODES] if req.shocks else None
    live = await _live_anchor_quotes()
    return causal.simulate(req.query, shocks, live)


@app.get("/api/causal/graph")
async def causal_graph():
    return {
        "nodes": [{"id": k, "label": v[0], "type": v[1], "symbol": v[2]} for k, v in causal.NODES.items()],
        "edges": [{"source": s, "target": t, "weight": w, "lag_days": lag, "why": why} for s, t, w, lag, why in causal.EDGES],
        "drivers": [{"id": k, "label": v[0]} for k, v in causal.NODES.items() if not k.startswith("s_")],
    }


@app.get("/api/causal/live")
async def causal_live():
    """Scenarios suggested by today's highest-impact headlines."""
    feed = await news.latest(limit=120)
    live = await _live_anchor_quotes()
    seen, out = set(), []
    for item in feed["items"]:
        if item["impactSeverity"] == "LOW" or not item.get("firstOrder"):
            continue
        triggers = causal.parse_triggers(item["title"])
        key = tuple(sorted(t["node"] for t in triggers))
        if not triggers or key in seen:
            continue
        seen.add(key)
        sim = causal.simulate(item["title"], None, live)
        out.append({"headline": item["title"], "source": item["source"], "link": item["link"],
                    "published": item["published"], "sentimentScore": item["sentimentScore"],
                    "simulation": {k: sim[k] for k in ("summary", "scores", "winners", "losers", "shocks")}})
        if len(out) >= 6:
            break
    return {"scenarios": out, "as_of": feed["as_of"]}


# ---------------------------------------------------------------------------
# Portfolio stress test
# ---------------------------------------------------------------------------
class Holding(BaseModel):
    symbol: str = Field(..., max_length=20)
    qty: float = Field(..., gt=0)
    avg_price: Optional[float] = None


class StressRequest(BaseModel):
    holdings: List[Holding] = Field(..., max_length=25)
    scenario: str = Field("", max_length=300)
    shocks: Optional[List[Shock]] = None


def _beta(stock: List[Dict[str, Any]], index: List[Dict[str, Any]]) -> Optional[float]:
    s = {c["t"] // 86400: c["c"] for c in stock}
    i = {c["t"] // 86400: c["c"] for c in index}
    days = sorted(set(s) & set(i))
    if len(days) < 40:
        return None
    rs, ri = [], []
    for a, b in zip(days, days[1:]):
        if s[a] and i[a]:
            rs.append(s[b] / s[a] - 1)
            ri.append(i[b] / i[a] - 1)
    mi, ms = sum(ri) / len(ri), sum(rs) / len(rs)
    cov = sum((x - mi) * (y - ms) for x, y in zip(ri, rs)) / (len(ri) - 1)
    var = sum((x - mi) ** 2 for x in ri) / (len(ri) - 1)
    return round(cov / var, 2) if var else None


@app.post("/api/portfolio/stress")
async def stress(req: StressRequest, request: Request):
    _limit(request, "stress", 20)
    shocks = [s.model_dump() for s in req.shocks] if req.shocks else None
    return await stress_core([h.model_dump() for h in req.holdings], req.scenario, shocks)


async def stress_core(holdings: List[Dict[str, Any]], scenario: str, shocks: Optional[List[Dict[str, Any]]] = None):
    """Shared by the stress-test route and the agent's stress_test_portfolio tool."""
    req = SimpleNamespace(holdings=[SimpleNamespace(symbol=h["symbol"], qty=float(h["qty"]), avg_price=h.get("avg_price"))
                                    for h in holdings], scenario=scenario)
    live = await _live_anchor_quotes()
    sim = causal.simulate(req.scenario, shocks, live)
    sector_impact = {s["id"]: s["impact"] for s in sim.get("sectors", [])}
    stock_sector = {}
    for node, stocks in causal.SECTOR_STOCKS.items():
        for st in stocks:
            stock_sector.setdefault(st, node)
    n50 = {s["s"]: s["sec"] for s in NIFTY50}

    try:
        index_c = await market.daily_closes("^NSEI")
    except Exception:
        index_c = []
    syms = [h.symbol.upper() for h in req.holdings]
    qmap = (await _safe(market.quotes(syms), "Holdings quotes"))["quotes"]

    async def hist(sym):
        try:
            return await market.daily_closes(sym)
        except Exception:
            return []
    histories = await asyncio.gather(*(hist(s) for s in syms))

    # broad-market leg: average shock across all sectors, scaled by beta
    market_leg = (sum(sector_impact.values()) / len(sector_impact)) if sector_impact else 0.0
    rows, total_val, total_pnl_shock = [], 0.0, 0.0
    for h, sym, hc in zip(req.holdings, syms, histories):
        q = qmap.get(sym)
        price = q["price"] if q else (hc[-1]["c"] if hc else None)
        if price is None:
            rows.append({"symbol": sym, "error": "No price available"})
            continue
        beta = _beta(hc, index_c) if hc and index_c else None
        node = stock_sector.get(sym)
        direct = sector_impact.get(node, 0.0) if node else 0.0
        # impact units -> % move: 1.0 unit ~ 8% move for a sector, scaled; market leg via beta
        pct = direct * 8 + (beta or 1.0) * market_leg * 4
        value = price * h.qty
        shock_pnl = value * pct / 100
        total_val += value
        total_pnl_shock += shock_pnl
        rows.append({
            "symbol": sym, "qty": h.qty, "price": price, "currency": "INR" if (q or {}).get("yf_symbol", ".NS").endswith((".NS", ".BO")) else None,
            "change_pct_str": (q or {}).get("change_pct_str"), "value": round(value, 2),
            "avg_price": h.avg_price, "unrealised_pnl": round((price - h.avg_price) * h.qty, 2) if h.avg_price else None,
            "beta": beta, "sector_node": causal.NODES[node][0] if node else n50.get(sym, "Unmapped"),
            "scenario_move_pct": round(pct, 2), "scenario_pnl": round(shock_pnl, 2),
        })
    return {
        "scenario": sim.get("summary") or sim.get("message"),
        "scores": sim.get("scores"),
        "holdings": rows,
        "portfolio_value": round(total_val, 2),
        "scenario_pnl": round(total_pnl_shock, 2),
        "scenario_pct": round(total_pnl_shock / total_val * 100, 2) if total_val else 0,
        "method": "move% = sector impact × 8 + beta(1y vs Nifty 50) × mean sector impact × 4",
    }


# ---------------------------------------------------------------------------
# Assistant
# ---------------------------------------------------------------------------
class ChatMessage(BaseModel):
    role: str
    content: str = Field(..., max_length=4000)


class ChatRequest(BaseModel):
    messages: List[ChatMessage] = Field(..., max_length=30)
    code: Optional[str] = None
    voice: bool = False


@app.post("/api/chat")
async def chat_endpoint(req: ChatRequest, request: Request):
    _limit(request, "chat", 15)
    return await assistant.chat([m.model_dump() for m in req.messages], req.code, req.voice)


assistant.HOOKS.update(overview=overview, stress=stress_core)


# ---------------------------------------------------------------------------
# User state sync (watchlist, holdings, tracked IPOs, SIP plans)
# ---------------------------------------------------------------------------
class StateBody(BaseModel):
    data: Dict[str, Any]


@app.post("/api/voice/transcribe")
async def voice_transcribe(request: Request, lang: Optional[str] = None):
    """Speech to text: the request body is the raw recording (webm, ogg, mp4 or wav)."""
    _limit(request, "stt", 30)
    try:
        text = await voice.transcribe(await request.body(), request.headers.get("content-type", "audio/webm"), lang)
    except voice.VoiceError as e:
        raise HTTPException(e.status, str(e))
    return {"text": text}


class SpeakBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=400)
    voice: str = "hannah"


@app.post("/api/voice/speak")
async def voice_speak(body: SpeakBody, request: Request):
    """Natural text to speech (WAV), one sentence or short phrase per call."""
    _limit(request, "tts", 40)
    try:
        audio = await voice.speak(body.text, body.voice)
    except voice.VoiceError as e:
        raise HTTPException(e.status, str(e))
    return Response(content=audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})


class PaperBody(BaseModel):
    paper: Dict[str, Any]


@app.post("/api/paper/review")
async def paper_review(body: PaperBody, request: Request):
    """Performance and behaviour report for a paper trading account, valued at live prices."""
    _limit(request, "paper", 30)
    try:
        return await paper.review(body.paper)
    except Exception as e:
        raise HTTPException(502, f"Review failed: {type(e).__name__}")


def _check_code(code: str) -> str:
    code = code.lower()
    if not store.valid_code(code):
        raise HTTPException(400, "Invalid sync code")
    return code


@app.get("/api/state/{code}")
async def get_state(code: str, request: Request):
    _limit(request, "state", 60)
    try:
        row = await store.get(_check_code(code))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(503, f"State store unavailable: {type(e).__name__}")
    return row or {"data": None, "updated_at": 0}


@app.put("/api/state/{code}")
async def put_state(code: str, body: StateBody, request: Request):
    _limit(request, "state", 60)
    try:
        updated = await store.put(_check_code(code), body.data)
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(413, str(e))
    except Exception as e:
        raise HTTPException(503, f"State store unavailable: {type(e).__name__}")
    return {"ok": True, "updated_at": updated}


class HistoryItem(BaseModel):
    kind: str = Field(..., max_length=32)
    title: str = Field(..., min_length=1, max_length=400)
    detail: Optional[Dict[str, Any]] = None


@app.get("/api/history/{code}")
async def get_history(code: str, request: Request, limit: int = Query(100, ge=1, le=200)):
    _limit(request, "state", 60)
    try:
        return {"items": await store.list_history(_check_code(code), limit)}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(503, f"History store unavailable: {type(e).__name__}")


@app.post("/api/history/{code}")
async def post_history(code: str, item: HistoryItem, request: Request):
    _limit(request, "history", 40)
    try:
        at = await store.add_history(_check_code(code), item.kind, item.title, item.detail)
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(503, f"History store unavailable: {type(e).__name__}")
    return {"ok": True, "at": at}


@app.delete("/api/history/{code}")
async def delete_history(code: str, request: Request):
    _limit(request, "state", 60)
    try:
        await store.clear_history(_check_code(code))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(503, f"History store unavailable: {type(e).__name__}")
    return {"ok": True}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")), reload=True)
