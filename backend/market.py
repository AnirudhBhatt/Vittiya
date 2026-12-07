"""Market data gateway (Yahoo Finance public chart / spark / search endpoints).

All calls are server side, cached, and degrade to the last good value with a
`stale` flag instead of fabricating prices.
"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

import httpx

import cache
from symbols import to_yahoo

# Yahoo rejects full desktop-browser user agents from non-browser clients; the short form is accepted.
UA = "Mozilla/5.0"
HOSTS = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"]

_client: Optional[httpx.AsyncClient] = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(8.0, connect=4.0),
            headers={"User-Agent": UA, "Accept": "application/json,text/plain,*/*"},
            follow_redirects=True,
        )
    return _client


class UpstreamError(Exception):
    pass


async def _get_json(path: str, params: Dict[str, Any]) -> Any:
    last: Exception | None = None
    for host in HOSTS:
        try:
            r = await client().get(f"{host}{path}", params=params)
            if r.status_code == 200:
                return r.json()
            last = UpstreamError(f"{r.status_code} from {host}{path}")
            if r.status_code == 404:
                break
        except (httpx.HTTPError, ValueError) as e:  # network or bad json
            last = e
    raise UpstreamError(str(last))


# ---------------------------------------------------------------------------
# Exchange sessions (used to tell users whether a price is live or a close)
# ---------------------------------------------------------------------------
SESSIONS = {
    # venue: (timezone, open HH:MM, close HH:MM). Lunch breaks are ignored; the freshness check below covers them.
    "NSE": ("Asia/Kolkata", (9, 15), (15, 30)),
    "NYSE": ("America/New_York", (9, 30), (16, 0)),
    "LSE": ("Europe/London", (8, 0), (16, 30)),
    "TSE": ("Asia/Tokyo", (9, 0), (15, 30)),
    "XETRA": ("Europe/Berlin", (9, 0), (17, 30)),
    "EU": ("Europe/Berlin", (9, 0), (17, 30)),  # Euronext, SIX, BME, Borsa Italiana, Nasdaq Nordic (all on CET)
    "HKEX": ("Asia/Hong_Kong", (9, 30), (16, 0)),
    "SSE": ("Asia/Shanghai", (9, 30), (15, 0)),
    "KRX": ("Asia/Seoul", (9, 0), (15, 30)),
    "TWSE": ("Asia/Taipei", (9, 0), (13, 30)),
    "ASX": ("Australia/Sydney", (10, 0), (16, 10)),
    "SGX": ("Asia/Singapore", (9, 0), (17, 0)),
    "IDX": ("Asia/Jakarta", (9, 0), (16, 0)),
    "BURSA": ("Asia/Kuala_Lumpur", (9, 0), (17, 0)),
    "NZX": ("Pacific/Auckland", (10, 0), (16, 45)),
    "SET": ("Asia/Bangkok", (10, 0), (16, 30)),
    "TADAWUL": ("Asia/Riyadh", (10, 0), (15, 10)),
    "TASE": ("Asia/Jerusalem", (9, 30), (17, 30)),
    "JSE": ("Africa/Johannesburg", (9, 0), (17, 0)),
    "EGX": ("Africa/Cairo", (10, 0), (14, 30)),
    "BIST": ("Europe/Istanbul", (10, 0), (18, 0)),
    "B3": ("America/Sao_Paulo", (10, 0), (18, 0)),
    "BMV": ("America/Mexico_City", (8, 30), (15, 0)),
    "BYMA": ("America/Argentina/Buenos_Aires", (11, 0), (17, 0)),
}
# Days with no trading (Monday = 0). Gulf and Egyptian markets close Friday and Saturday; Tel Aviv only
# Saturday here, so either of its trading weeks is covered (the freshness check settles Sundays).
WEEKENDS = {"TADAWUL": {4, 5}, "EGX": {4, 5}, "TASE": {5}}

_INDEX_VENUES = {
    "^FTSE": "LSE", "^N225": "TSE", "^GDAXI": "XETRA", "^HSI": "HKEX", "000001.SS": "SSE", "399001.SZ": "SSE",
    "^KS11": "KRX", "^KQ11": "KRX", "^TWII": "TWSE", "^AXJO": "ASX", "^AORD": "ASX", "^STI": "SGX", "^JKSE": "IDX",
    "^KLSE": "BURSA", "^NZ50": "NZX", "^SET.BK": "SET", "^TASI.SR": "TADAWUL", "^TA125.TA": "TASE", "^J203.JO": "JSE",
    "^CASE30": "EGX", "XU100.IS": "BIST", "^FCHI": "EU", "^STOXX50E": "EU", "^IBEX": "EU", "FTSEMIB.MI": "EU",
    "^SSMI": "EU", "^AEX": "EU", "^OMX": "EU", "^BFX": "EU", "^BVSP": "B3", "^MXX": "BMV", "^MERV": "BYMA",
}
_SUFFIX_VENUES = {
    ".L": "LSE", ".T": "TSE", ".DE": "XETRA", ".F": "XETRA", ".HK": "HKEX", ".SS": "SSE", ".SZ": "SSE", ".KS": "KRX",
    ".KQ": "KRX", ".TW": "TWSE", ".TWO": "TWSE", ".AX": "ASX", ".SI": "SGX", ".JK": "IDX", ".KL": "BURSA", ".NZ": "NZX",
    ".BK": "SET", ".SR": "TADAWUL", ".TA": "TASE", ".JO": "JSE", ".CA": "EGX", ".IS": "BIST", ".PA": "EU", ".AS": "EU",
    ".BR": "EU", ".MC": "EU", ".MI": "EU", ".SW": "EU", ".ST": "EU", ".SA": "B3", ".MX": "BMV", ".BA": "BYMA",
    ".TO": "NYSE", ".V": "NYSE",
}


def venue_for(yf_symbol: str) -> str:
    s = yf_symbol.upper()
    if s.endswith((".NS", ".BO")) or s in {"^NSEI", "^BSESN", "^NSEBANK", "^NSEMDCP50", "^CNXIT", "^INDIAVIX"}:
        return "NSE"
    if s.endswith("=F"):
        return "FUT"
    if s.endswith("=X"):
        return "FX"
    if s in _INDEX_VENUES:
        return _INDEX_VENUES[s]
    if "." in s:
        venue = _SUFFIX_VENUES.get(s[s.rindex("."):])
        if venue:
            return venue
    if s.startswith("^") or "." not in s:
        return "NYSE"
    return "OTHER"


def is_session_open(venue: str, now: Optional[datetime] = None) -> bool:
    now = now or datetime.now(timezone.utc)
    if venue in SESSIONS:
        tz, (oh, om), (ch, cm) = SESSIONS[venue]
        local = now.astimezone(ZoneInfo(tz))
        if local.weekday() in WEEKENDS.get(venue, {5, 6}):
            return False
        mins = local.hour * 60 + local.minute
        return oh * 60 + om <= mins <= ch * 60 + cm
    ny = now.astimezone(ZoneInfo("America/New_York"))
    if venue == "FX":  # Sunday 17:00 ET -> Friday 17:00 ET
        wd, h = ny.weekday(), ny.hour
        if wd == 5 or (wd == 6 and h < 17) or (wd == 4 and h >= 17):
            return False
        return True
    if venue == "FUT":  # CME Globex: Sun 18:00 -> Fri 17:00 ET, daily break 17-18
        wd, h = ny.weekday(), ny.hour
        if wd == 5 or (wd == 6 and h < 18) or (wd == 4 and h >= 17):
            return False
        return h != 17
    return False


def market_state(yf_symbol: str, last_ts: Optional[int]) -> str:
    venue = venue_for(yf_symbol)
    open_now = is_session_open(venue)
    if open_now and last_ts and time.time() - last_ts > 45 * 60:
        open_now = False  # exchange holiday / halted: no fresh prints
    return "OPEN" if open_now else "CLOSED"


# ---------------------------------------------------------------------------
# Quotes
# ---------------------------------------------------------------------------
def _fmt_change(change: float, pct: float) -> Dict[str, Any]:
    sign = "+" if change >= 0 else ""
    return {
        "change": round(change, 4),
        "change_pct": round(pct, 3),
        "change_str": f"{sign}{change:,.2f}",
        "change_pct_str": f"{sign}{pct:.2f}%",
        "is_positive": change >= 0,
    }


async def _spark_batch(yf_symbols: List[str]) -> Dict[str, Dict[str, Any]]:
    data = await _get_json(
        "/v8/finance/spark",
        {"symbols": ",".join(yf_symbols), "range": "1d", "interval": "15m"},
    )
    out: Dict[str, Dict[str, Any]] = {}
    for sym, d in (data or {}).items():
        if not isinstance(d, dict):
            continue
        closes = [c for c in (d.get("close") or []) if c is not None]
        ts = d.get("timestamp") or []
        price = d.get("fulldayPrice") or (closes[-1] if closes else None)
        prev = d.get("previousClose") or d.get("chartPreviousClose")
        if price is None or not prev:
            continue
        change = d.get("fulldayChange")
        if change is None:
            change = price - prev
        pct = d.get("fulldayChangePercent")
        if pct is None:
            pct = change / prev * 100 if prev else 0.0
        last_ts = ts[-1] if ts else None
        out[sym] = {
            "yf_symbol": sym,
            "price": round(float(price), 4),
            "prev_close": round(float(prev), 4),
            **_fmt_change(float(change), float(pct)),
            "sparkline": [round(float(c), 4) for c in closes[-40:]],
            "last_trade": last_ts,
            "market_state": market_state(sym, last_ts),
        }
    return out


async def quotes(symbols: List[str], ttl: float = 30) -> Dict[str, Any]:
    """Batch quotes keyed by the caller's original symbol."""
    mapping = {s: to_yahoo(s) for s in symbols if s.strip()}
    yf_list = sorted(set(mapping.values()))
    results: Dict[str, Dict[str, Any]] = {}
    stale_any = False

    async def load_chunk(chunk: List[str]):
        nonlocal stale_any
        key = "spark:" + ",".join(chunk)
        try:
            value, stale = await cache.cached(key, ttl, lambda: _spark_batch(chunk))
        except Exception:
            # fall back to per-symbol cache entries if they exist
            for s in chunk:
                hit = cache.peek(f"q:{s}")
                if hit:
                    results[s] = {**hit[1], "stale": True}
                    stale_any = True
            return
        stale_any = stale_any or stale
        for s, q in value.items():
            cache.put(f"q:{s}", q)
            results[s] = {**q, "stale": stale}

    chunks = [yf_list[i:i + 20] for i in range(0, len(yf_list), 20)]
    await asyncio.gather(*(load_chunk(c) for c in chunks))

    out = {}
    for original, yf in mapping.items():
        if yf in results:
            out[original] = {"symbol": original, **results[yf]}
    return {"quotes": out, "stale": stale_any, "as_of": int(time.time())}


# ---------------------------------------------------------------------------
# Candles
# ---------------------------------------------------------------------------
TIMEFRAMES = {
    "1D": ("1d", "5m", 60),
    "1W": ("5d", "30m", 120),
    "1M": ("1mo", "1d", 600),
    "3M": ("3mo", "1d", 900),
    "6M": ("6mo", "1d", 1800),
    "1Y": ("1y", "1d", 1800),
    "5Y": ("5y", "1wk", 3600),
}


async def _chart(yf_symbol: str, rng: str, interval: str) -> Dict[str, Any]:
    data = await _get_json(
        f"/v8/finance/chart/{yf_symbol}",
        {"range": rng, "interval": interval, "includePrePost": "false", "events": "div,splits"},
    )
    result = ((data or {}).get("chart") or {}).get("result")
    if not result:
        err = ((data or {}).get("chart") or {}).get("error") or {}
        raise UpstreamError(err.get("description") or "No data for symbol")
    r = result[0]
    meta = r.get("meta") or {}
    ts = r.get("timestamp") or []
    q = ((r.get("indicators") or {}).get("quote") or [{}])[0]
    candles = []
    for i, t in enumerate(ts):
        o, h, low, c = (q.get(k, [None] * len(ts))[i] for k in ("open", "high", "low", "close"))
        if None in (o, h, low, c):
            continue
        v = (q.get("volume") or [0] * len(ts))[i] or 0
        candles.append({"t": int(t), "o": round(o, 4), "h": round(h, 4), "l": round(low, 4), "c": round(c, 4), "v": int(v)})

    divs = []
    for d in ((r.get("events") or {}).get("dividends") or {}).values():
        divs.append({"date": int(d.get("date", 0)), "amount": d.get("amount")})
    divs.sort(key=lambda x: x["date"], reverse=True)

    price = meta.get("regularMarketPrice")
    prev = meta.get("previousClose") or meta.get("chartPreviousClose")
    if rng != "1d":
        prev = meta.get("previousClose") or prev
    last_ts = meta.get("regularMarketTime")
    quote = None
    if price is not None and prev:
        quote = {
            "price": price,
            "prev_close": prev,
            **_fmt_change(price - prev, (price - prev) / prev * 100),
        }
    return {
        "yf_symbol": meta.get("symbol", yf_symbol),
        "name": meta.get("longName") or meta.get("shortName") or yf_symbol,
        "short_name": meta.get("shortName"),
        "currency": meta.get("currency") or "INR",
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "instrument_type": meta.get("instrumentType"),
        "timezone": meta.get("exchangeTimezoneName"),
        "day_high": meta.get("regularMarketDayHigh"),
        "day_low": meta.get("regularMarketDayLow"),
        "volume": meta.get("regularMarketVolume"),
        "high_52w": meta.get("fiftyTwoWeekHigh"),
        "low_52w": meta.get("fiftyTwoWeekLow"),
        "last_trade": last_ts,
        "market_state": market_state(meta.get("symbol", yf_symbol), last_ts),
        "quote": quote,
        "candles": candles,
        "dividends": divs[:8],
    }


async def candles(symbol: str, timeframe: str = "1D") -> Dict[str, Any]:
    tf = timeframe.upper()
    if tf not in TIMEFRAMES:
        tf = "1D"
    rng, interval, ttl = TIMEFRAMES[tf]
    yf = to_yahoo(symbol)
    value, stale = await cache.cached(f"chart:{yf}:{tf}", ttl, lambda: _chart(yf, rng, interval))
    return {"symbol": symbol, "timeframe": tf, "interval": interval, "stale": stale, **value}


async def stock_detail(symbol: str) -> Dict[str, Any]:
    """Quote + intraday candles + 52w stats + dividends for a single instrument."""
    yf = to_yahoo(symbol)
    intraday, stale = await cache.cached(f"chart:{yf}:1D", 30, lambda: _chart(yf, "1d", "5m"))
    try:
        yearly, _ = await cache.cached(f"chart:{yf}:1Y", 1800, lambda: _chart(yf, "1y", "1d"))
    except Exception:
        yearly = {"candles": [], "dividends": []}

    closes = [c["c"] for c in yearly.get("candles", [])]
    perf = {}
    for label, n in (("1W", 5), ("1M", 21), ("3M", 63), ("6M", 126)):
        if len(closes) > n:
            perf[label] = round((closes[-1] / closes[-n - 1] - 1) * 100, 2)
    if len(closes) > 200:
        perf["1Y"] = round((closes[-1] / closes[0] - 1) * 100, 2)
    vols = [c["v"] for c in yearly.get("candles", [])[-50:] if c["v"]]
    avg_vol = int(sum(vols) / len(vols)) if vols else None

    # Annualised volatility from daily log returns
    import math
    rets = [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes)) if closes[i - 1] > 0]
    vol = None
    if len(rets) > 20:
        mean = sum(rets) / len(rets)
        var = sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)
        vol = round(math.sqrt(var) * math.sqrt(252) * 100, 2)

    q = intraday.get("quote") or {}
    return {
        "symbol": symbol.upper(),
        **{k: v for k, v in intraday.items() if k not in ("candles",)},
        **({"price": q.get("price"), "prev_close": q.get("prev_close")} if q else {}),
        **{k: q[k] for k in ("change", "change_pct", "change_str", "change_pct_str", "is_positive") if k in q},
        "candles": intraday.get("candles", []),
        "performance": perf,
        "avg_volume_50d": avg_vol,
        "volatility_1y": vol,
        "dividends": yearly.get("dividends") or intraday.get("dividends") or [],
        "stale": stale,
    }


async def daily_closes(symbol: str, rng: str = "1y") -> List[Dict[str, Any]]:
    yf = to_yahoo(symbol)
    tf = {"1y": "1Y", "6mo": "6M", "5y": "5Y"}.get(rng, "1Y")
    data = await candles(yf, tf)
    return data["candles"]


# ---------------------------------------------------------------------------
# Search
# ---------------------------------------------------------------------------
async def _search(q: str) -> List[Dict[str, Any]]:
    data = await _get_json(
        "/v1/finance/search",
        {"q": q, "quotesCount": 10, "newsCount": 0, "enableFuzzyQuery": "false", "region": "IN"},
    )
    out = []
    for item in (data or {}).get("quotes", []):
        sym = item.get("symbol")
        if not sym:
            continue
        out.append({
            "symbol": sym[:-3] if sym.endswith(".NS") else sym,
            "yf_symbol": sym,
            "name": item.get("longname") or item.get("shortname") or sym,
            "exchange": item.get("exchDisp") or item.get("exchange"),
            "type": item.get("quoteType") or item.get("typeDisp"),
            "sector": item.get("sectorDisp") or item.get("sector"),
        })
    # Prefer NSE listings first for an India-focused terminal
    out.sort(key=lambda x: (0 if x["yf_symbol"].endswith(".NS") else 1 if x["yf_symbol"].endswith(".BO") else 2))
    return out


async def search(q: str) -> List[Dict[str, Any]]:
    q = q.strip()
    if not q:
        return []
    value, _ = await cache.cached(f"search:{q.lower()}", 3600, lambda: _search(q))
    return value


def utc_iso(ts: Optional[int]) -> Optional[str]:
    if not ts:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def ist_now() -> datetime:
    return datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
