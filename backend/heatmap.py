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
