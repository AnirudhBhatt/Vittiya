"""
Technical stock screens over the Nifty 50, Nifty Next 50 and Nifty Midcap 150 members.

Each stock's last year of daily candles (the current session's bar included while the
market is open) is pulled live and scored with standard indicators: RSI(14, Wilder),
MACD(12, 26, 9), 20-day and 52-week highs and lows, volume against its 20-day average,
and the 50/200-day moving averages.
"""
from __future__ import annotations

import asyncio
import time
from typing import Any, Dict, List, Optional

import cache
import heatmap
import market
from symbols import to_yahoo

UNIVERSE = ("nifty50", "next50", "midcap150")

SCREENS: Dict[str, Dict[str, str]] = {
    "breakout_20d": {"title": "Resistance breakouts", "tone": "bullish",
                     "desc": "Closed above the highest high of the previous 20 sessions."},
    "macd_bull": {"title": "MACD above signal line", "tone": "bullish",
                  "desc": "MACD line crossed above its signal line in the last 2 sessions."},
    "rsi_oversold": {"title": "RSI oversold", "tone": "bullish",
                     "desc": "14-day RSI below 30: selling may be stretched."},
    "high_52w": {"title": "52-week highs", "tone": "bullish",
                 "desc": "Traded at or above the previous 52-week high."},
    "golden_cross": {"title": "Golden cross", "tone": "bullish",
                     "desc": "50-day average crossed above the 200-day average in the last 10 sessions."},
    "volume_shockers": {"title": "Volume shockers", "tone": "neutral",
                        "desc": "Volume at least 2.5 times the 20-day average."},
    "breakdown_20d": {"title": "Support breakdowns", "tone": "bearish",
                      "desc": "Closed below the lowest low of the previous 20 sessions."},
    "macd_bear": {"title": "MACD below signal line", "tone": "bearish",
                  "desc": "MACD line crossed below its signal line in the last 2 sessions."},
    "rsi_overbought": {"title": "RSI overbought", "tone": "bearish",
                       "desc": "14-day RSI above 70: buying may be stretched."},
    "low_52w": {"title": "52-week lows", "tone": "bearish",
                "desc": "Traded at or below the previous 52-week low."},
    "death_cross": {"title": "Death cross", "tone": "bearish",
                    "desc": "50-day average crossed below the 200-day average in the last 10 sessions."},
}


def _ema(values: List[float], n: int) -> List[float]:
    k = 2 / (n + 1)
    out = [values[0]]
    for v in values[1:]:
        out.append(v * k + out[-1] * (1 - k))
    return out


def _rsi(closes: List[float], n: int = 14) -> Optional[float]:
    if len(closes) <= n:
        return None
    gains = losses = 0.0
    for i in range(1, n + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0)
        losses += max(-d, 0)
    ag, al = gains / n, losses / n
    for i in range(n + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (n - 1) + max(d, 0)) / n
        al = (al * (n - 1) + max(-d, 0)) / n
    return 100.0 if al == 0 else round(100 - 100 / (1 + ag / al), 1)


def _sma(values: List[float], n: int, end: int) -> Optional[float]:
    if end < n:
        return None
    return sum(values[end - n:end]) / n


def analyse(candles: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if len(candles) < 60:
        return None
    c = [x["c"] for x in candles]
    h = [x["h"] for x in candles]
    lo = [x["l"] for x in candles]
    v = [x["v"] for x in candles]
    last = candles[-1]
    prev_close = c[-2]

    macd_line = [a - b for a, b in zip(_ema(c, 12), _ema(c, 26))]
    signal = _ema(macd_line, 9)
    diff = [m - s for m, s in zip(macd_line, signal)]
    crossed = any((diff[-i] > 0) != (diff[-i - 1] > 0) for i in (1, 2))
    macd_bull = crossed and diff[-1] > 0
    macd_bear = crossed and diff[-1] < 0

    prior20_high, prior20_low = max(h[-21:-1]), min(lo[-21:-1])
    prior_year = candles[-253:-1] if len(candles) > 253 else candles[:-1]
    high52 = max(x["h"] for x in prior_year)
    low52 = min(x["l"] for x in prior_year)

    avg_vol = sum(v[-21:-1]) / 20 if len(v) > 21 else 0
    vol_ratio = round(last["v"] / avg_vol, 2) if avg_vol else None

    golden = death = False
    if len(c) >= 210:
        for k in range(len(c) - 10, len(c)):
            a50, a200 = _sma(c, 50, k + 1), _sma(c, 200, k + 1)
            p50, p200 = _sma(c, 50, k), _sma(c, 200, k)
            if None in (a50, a200, p50, p200):
                continue
            golden |= a50 > a200 and p50 <= p200
            death |= a50 < a200 and p50 >= p200
    sma50, sma200 = _sma(c, 50, len(c)), _sma(c, 200, len(c))
    rsi = _rsi(c[-120:])

    flags = {
        "breakout_20d": last["c"] > prior20_high,
        "breakdown_20d": last["c"] < prior20_low,
        "macd_bull": macd_bull,
        "macd_bear": macd_bear,
        "rsi_oversold": rsi is not None and rsi < 30,
        "rsi_overbought": rsi is not None and rsi > 70,
        "high_52w": last["h"] >= high52,
        "low_52w": last["l"] <= low52,
        "volume_shockers": bool(vol_ratio and vol_ratio >= 2.5),
        "golden_cross": golden,
        "death_cross": death,
    }
    return {
        "price": last["c"], "change_pct": round((last["c"] / prev_close - 1) * 100, 2) if prev_close else 0,
        "rsi": rsi, "macd": round(macd_line[-1], 2), "macd_signal": round(signal[-1], 2),
        "high_20d": prior20_high, "low_20d": prior20_low, "high_52w": round(max(high52, last["h"]), 2),
        "low_52w": round(min(low52, last["l"]), 2), "volume": last["v"], "vol_ratio": vol_ratio,
        "sma50": round(sma50, 2) if sma50 else None, "sma200": round(sma200, 2) if sma200 else None,
        "date": time.strftime("%Y-%m-%d", time.gmtime(last["t"] + 19800)),
        "closes": [round(x, 2) for x in c[-60:]],
        "screens": [k for k, on in flags.items() if on],
    }


async def _scan() -> Dict[str, Any]:
    lists = await asyncio.gather(*(heatmap._members(k) for k in UNIVERSE))
    members: Dict[str, Dict[str, str]] = {}
    for key, rows in zip(UNIVERSE, lists):
        for m in rows:
            members.setdefault(m["symbol"], {**m, "index": heatmap.INDICES[key]["name"]})

    sem = asyncio.Semaphore(16)

    async def one(m):
        async with sem:
            try:
                d = await market._chart(to_yahoo(m["symbol"]), "1y", "1d")
            except Exception:
                return None
        a = analyse(d.get("candles") or [])
        if not a:
            return None
        return {"symbol": m["symbol"], "name": m["name"], "sector": m["industry"], "index": m["index"],
                "market_state": d.get("market_state"), **a}

    rows = [r for r in await asyncio.gather(*(one(m) for m in members.values())) if r]
    if len(rows) < len(members) * 0.6:
        raise RuntimeError("Too few stocks could be scanned right now")
    return {"rows": rows, "as_of": int(time.time()), "scanned": len(rows), "universe_size": len(members)}


async def scan() -> Dict[str, Any]:
    data, stale = await cache.cached("screens:scan", 900, _scan, max_stale=6 * 3600)
    counts = {k: sum(1 for r in data["rows"] if k in r["screens"]) for k in SCREENS}
    return {
        **data, "stale": stale,
        "screens": [{"key": k, **v, "count": counts[k]} for k, v in SCREENS.items()],
        "market_state": "OPEN" if any(r.get("market_state") == "OPEN" for r in data["rows"]) else "CLOSED",
        "universe": "Nifty 50, Nifty Next 50 and Nifty Midcap 150",
        "method": "Daily candles for the last year; RSI(14) Wilder smoothing, MACD(12,26,9), 20-day and 52-week extremes exclude the latest session, volume vs the previous 20 sessions.",
        "source": "Constituents: NSE Indices. Candles: Yahoo Finance daily OHLCV.",
    }


async def run(screen: str, limit: int = 15) -> Dict[str, Any]:
    """One screen's matches, ordered by how strongly they qualify."""
    if screen not in SCREENS:
        return {"error": f"Unknown screen. Options: {', '.join(SCREENS)}"}
    data = await scan()
    rows = [r for r in data["rows"] if screen in r["screens"]]
    order = {
        "rsi_oversold": lambda r: r["rsi"], "rsi_overbought": lambda r: -r["rsi"],
        "volume_shockers": lambda r: -(r["vol_ratio"] or 0),
        "low_52w": lambda r: r["change_pct"], "breakdown_20d": lambda r: r["change_pct"],
        "macd_bear": lambda r: r["change_pct"], "death_cross": lambda r: r["change_pct"],
    }.get(screen, lambda r: -r["change_pct"])
    rows.sort(key=order)
    slim = [{k: r[k] for k in ("symbol", "name", "sector", "price", "change_pct", "rsi", "vol_ratio", "high_52w", "low_52w", "date")}
            for r in rows[:limit]]
    return {"screen": SCREENS[screen]["title"], "rule": SCREENS[screen]["desc"], "matches": len(rows),
            "stocks": slim, "universe": data["universe"], "as_of": data["as_of"],
            "sources": [{"title": "NSE Indices constituents", "url": "https://www.niftyindices.com/"},
                        {"title": "Yahoo Finance price history", "url": "https://finance.yahoo.com/"}]}
