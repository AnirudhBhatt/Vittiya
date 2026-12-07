"""
Stock heatmap: index constituents from NSE Indices with live quotes, grouped by sector.

Members and sectors come from the official constituent lists on niftyindices.com
(refreshed daily). Prices and moves are live quotes; tile size uses the traded value
from the latest NSE session bhavcopy.
"""
from __future__ import annotations

import asyncio
import time
from typing import Any, Dict, List

import cache
import market
import universe

BASE = "https://niftyindices.com/IndexConstituent/"
INDICES: Dict[str, Dict[str, str]] = {
    "nifty50": {"name": "Nifty 50", "file": "ind_nifty50list.csv"},
    "next50": {"name": "Nifty Next 50", "file": "ind_niftynext50list.csv"},
    "midcap150": {"name": "Nifty Midcap 150", "file": "ind_niftymidcap150list.csv"},
    "bank": {"name": "Nifty Bank", "file": "ind_niftybanklist.csv"},
    "it": {"name": "Nifty IT", "file": "ind_niftyitlist.csv"},
}


async def _members(key: str) -> List[Dict[str, str]]:
    async def load():
        r = await market.client().get(BASE + INDICES[key]["file"], headers={"User-Agent": "Mozilla/5.0"}, timeout=12)
        r.raise_for_status()
        rows = []
        for line in r.text.splitlines()[1:]:
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 3 and parts[2]:
                # Company names can contain commas; the last four fields are fixed.
                name = ",".join(parts[:-4]) if len(parts) > 5 else parts[0]
                rows.append({"symbol": parts[-3], "name": name, "industry": parts[-4]})
        if len(rows) < 5:
            raise RuntimeError("Index list looks incomplete")
        return rows

    return (await cache.cached(f"heatmap:members:{key}", 86400, load, max_stale=7 * 86400))[0]


async def stocks(index: str = "nifty50") -> Dict[str, Any]:
    index = index if index in INDICES else "nifty50"
    members, data = await asyncio.gather(_members(index), universe._market("india"))
    session = {r["symbol"]: r.get("last") or {} for r in data["rows"]}
    live = (await market.quotes([m["symbol"] for m in members], ttl=60))["quotes"]

    items = []
    state = "CLOSED"
    for m in members:
        q = live.get(m["symbol"])
        last = session.get(m["symbol"], {})
        price = q["price"] if q else last.get("close")
        pct = q["change_pct"] if q else last.get("change_pct")
        if price is None or pct is None:
            continue
        if q and q.get("market_state") == "OPEN":
            state = "OPEN"
        items.append({
            "symbol": m["symbol"], "name": m["name"], "sector": m["industry"],
            "price": price, "change_pct": round(pct, 2),
            "value_traded": last.get("turnover") or 0,
            "sparkline": (q or {}).get("sparkline", [])[-30:],
        })

    sectors: Dict[str, Dict[str, Any]] = {}
    for i in items:
        s = sectors.setdefault(i["sector"], {"sector": i["sector"], "count": 0, "adv": 0, "dec": 0, "w": 0.0, "wsum": 0.0})
        w = max(i["value_traded"], 1)
        s["count"] += 1
        s["adv"] += i["change_pct"] > 0
        s["dec"] += i["change_pct"] < 0
        s["w"] += w
        s["wsum"] += w * i["change_pct"]
    sector_list = sorted(({"sector": s["sector"], "count": s["count"], "advancers": s["adv"], "decliners": s["dec"],
                           "change_pct": round(s["wsum"] / s["w"], 2) if s["w"] else 0} for s in sectors.values()),
                         key=lambda s: -s["change_pct"])

    return {
        "index": index, "index_name": INDICES[index]["name"],
        "indices": [{"key": k, "name": v["name"]} for k, v in INDICES.items()],
        "items": items, "sectors": sector_list,
        "advancers": sum(1 for i in items if i["change_pct"] > 0),
        "decliners": sum(1 for i in items if i["change_pct"] < 0),
        "unchanged": sum(1 for i in items if i["change_pct"] == 0),
        "market_state": state, "session_date": data.get("session_date"), "as_of": int(time.time()),
        "size_basis": "Traded value in the latest NSE session (₹ Cr)",
        "source": "Constituents: NSE Indices. Prices: live quotes. Traded value: NSE bhavcopy.",
    }


# ---------------------------------------------------------------------------
# World indices: benchmark indices grouped by region, for the world treemap
# ---------------------------------------------------------------------------
# (Yahoo symbol, tile label, country, full name, region)
WORLD: List[tuple] = [
    ("^GSPC", "S&P 500", "United States", "S&P 500", "Americas"),
    ("^IXIC", "Nasdaq", "United States", "Nasdaq Composite", "Americas"),
    ("^DJI", "Dow", "United States", "Dow Jones Industrial Average", "Americas"),
    ("^RUT", "Russell 2000", "United States", "Russell 2000", "Americas"),
    ("^GSPTSE", "TSX", "Canada", "S&P/TSX Composite", "Americas"),
    ("^BVSP", "Bovespa", "Brazil", "Ibovespa", "Americas"),
    ("^MXX", "IPC", "Mexico", "S&P/BMV IPC", "Americas"),
    ("^MERV", "Merval", "Argentina", "S&P Merval", "Americas"),
    ("^FTSE", "FTSE 100", "United Kingdom", "FTSE 100", "Europe"),
    ("^GDAXI", "DAX", "Germany", "DAX 40", "Europe"),
    ("^FCHI", "CAC 40", "France", "CAC 40", "Europe"),
    ("^STOXX50E", "Stoxx 50", "Eurozone", "Euro Stoxx 50", "Europe"),
    ("^IBEX", "IBEX 35", "Spain", "IBEX 35", "Europe"),
    ("FTSEMIB.MI", "FTSE MIB", "Italy", "FTSE MIB", "Europe"),
    ("^SSMI", "SMI", "Switzerland", "Swiss Market Index", "Europe"),
    ("^AEX", "AEX", "Netherlands", "AEX", "Europe"),
    ("^OMX", "OMXS30", "Sweden", "OMX Stockholm 30", "Europe"),
    ("^BFX", "BEL 20", "Belgium", "BEL 20", "Europe"),
    ("XU100.IS", "BIST 100", "Turkey", "BIST 100", "Europe"),
    ("^NSEI", "Nifty 50", "India", "Nifty 50", "Asia Pacific"),
    ("^BSESN", "Sensex", "India", "BSE Sensex", "Asia Pacific"),
    ("^N225", "Nikkei", "Japan", "Nikkei 225", "Asia Pacific"),
    ("000001.SS", "Shanghai", "China", "SSE Composite", "Asia Pacific"),
    ("399001.SZ", "Shenzhen", "China", "SZSE Component", "Asia Pacific"),
    ("^HSI", "Hang Seng", "Hong Kong", "Hang Seng Index", "Asia Pacific"),
    ("^KS11", "KOSPI", "South Korea", "KOSPI", "Asia Pacific"),
    ("^TWII", "TAIEX", "Taiwan", "TAIEX", "Asia Pacific"),
    ("^AXJO", "ASX 200", "Australia", "S&P/ASX 200", "Asia Pacific"),
    ("^STI", "STI", "Singapore", "Straits Times Index", "Asia Pacific"),
    ("^JKSE", "JCI", "Indonesia", "Jakarta Composite", "Asia Pacific"),
    ("^KLSE", "KLCI", "Malaysia", "FTSE Bursa Malaysia KLCI", "Asia Pacific"),
    ("^NZ50", "NZX 50", "New Zealand", "S&P/NZX 50", "Asia Pacific"),
    ("^SET.BK", "SET", "Thailand", "SET Index", "Asia Pacific"),
    ("^TASI.SR", "Tadawul", "Saudi Arabia", "Tadawul All Share", "Middle East & Africa"),
    ("^TA125.TA", "TA-125", "Israel", "TA-125", "Middle East & Africa"),
    ("^J203.JO", "JSE", "South Africa", "FTSE/JSE All Share", "Middle East & Africa"),
    ("^CASE30", "EGX 30", "Egypt", "EGX 30", "Middle East & Africa"),
]


async def world() -> Dict[str, Any]:
    live = (await market.quotes([w[0] for w in WORLD], ttl=60))["quotes"]
    items = []
    for yf, label, country, full, region in WORLD:
        q = live.get(yf)
        if not q or q.get("price") is None or q.get("change_pct") is None or not q.get("sparkline"):
            continue  # no recent prints: left out rather than shown with a flat 0% that may not be true
        state = q.get("market_state", "CLOSED")
        items.append({
            "symbol": label, "ticker": yf, "name": f"{full} · {country}", "sector": region,
            "price": q["price"], "change_pct": round(q["change_pct"], 2), "value_traded": 0,
            "sparkline": (q.get("sparkline") or [])[-30:], "market_state": state, "price_prefix": "",
            "note": f"{country} · {'open now' if state == 'OPEN' else 'closed'}",
            "stale": bool(q.get("stale")),
        })

    regions: Dict[str, Dict[str, Any]] = {}
    for i in items:
        r = regions.setdefault(i["sector"], {"sector": i["sector"], "count": 0, "advancers": 0, "decliners": 0, "sum": 0.0})
        r["count"] += 1
        r["advancers"] += i["change_pct"] > 0
        r["decliners"] += i["change_pct"] < 0
        r["sum"] += i["change_pct"]
    region_list = sorted(({"sector": r["sector"], "count": r["count"], "advancers": r["advancers"], "decliners": r["decliners"],
                           "change_pct": round(r["sum"] / r["count"], 2)} for r in regions.values()),
                         key=lambda r: -r["change_pct"])
    return {
        "index": "world", "index_name": "World indices", "indices": [],
        "items": items, "sectors": region_list,
        "advancers": sum(1 for i in items if i["change_pct"] > 0),
        "decliners": sum(1 for i in items if i["change_pct"] < 0),
        "unchanged": sum(1 for i in items if i["change_pct"] == 0),
        "open_count": sum(1 for i in items if i["market_state"] == "OPEN"),
        "market_state": "OPEN" if any(i["market_state"] == "OPEN" for i in items) else "CLOSED",
        "session_date": None, "as_of": int(time.time()),
        "size_basis": "Every index gets the same area; region strength is the simple average of its indices",
        "source": "Live index quotes from Yahoo Finance.",
    }
