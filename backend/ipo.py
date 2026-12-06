"""IPO calendar with grey-market premium.

Live data: IPO Guru developer API (free plan) when IPOGURU_API_KEY is set.
Attribution to ipoguru.in is required by their terms and is returned in the
payload so the UI can show it. Without a key, or when the feed fails, the API
says the data is unavailable rather than showing old figures.
"""

from __future__ import annotations

import os
import re
from datetime import date, datetime
from typing import Any, Dict, Optional

import cache
from market import client

API = "https://www.ipoguru.in/api/v2"


def _num(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        return float(re.sub(r"[^0-9.\-]", "", str(v)))
    except ValueError:
        return None


def rating(gmp_pct: Optional[float], subs: Optional[float]) -> str:
    """Indicative signal from GMP % and subscription (not advice)."""
    score = 0.0
    if gmp_pct is not None:
        score += max(-2, min(3, gmp_pct / 10))
    if subs is not None:
        score += 1.5 if subs >= 50 else 1 if subs >= 10 else 0.5 if subs >= 2 else -0.5 if subs < 1 else 0
    if gmp_pct is None and subs is None:
        return "NO DATA"
    if score >= 3:
        return "STRONG DEMAND"
    if score >= 1.5:
        return "POSITIVE"
    if score >= 0.5:
        return "NEUTRAL"
    return "WEAK"


def _fmt_date(d: Optional[str]) -> Optional[str]:
    if not d:
        return None
    try:
        return datetime.strptime(d[:10], "%Y-%m-%d").strftime("%d %b")
    except ValueError:
        return d


def _map_live(it: Dict[str, Any]) -> Dict[str, Any]:
    g = it.get("gmp") or {}
    status_raw = (it.get("status") or "").lower()
    status = "ACTIVE" if status_raw == "open" else "UPCOMING" if status_raw == "upcoming" else "CLOSED"
    if it.get("is_listed"):
        status = "LISTED"
    gmp_price = _num(g.get("price"))
    gmp_pct = _num(g.get("percentage"))
    subs = _num(it.get("subscription_total"))
    lot = it.get("lot_size")
    close = it.get("close_date")
    return {
        "id": it.get("slug"),
        "companyName": it.get("display_name") or it.get("name"),
        "symbol": (it.get("slug") or "").upper()[:12],
        "category": "SME" if (it.get("type") or "").upper() == "SME" else "Mainboard",
        "status": status,
        "sector": it.get("sector") or it.get("industry"),
        "priceBand": f"₹{it['price_band']}" if it.get("price_band") else None,
        "lotSize": f"{lot} Shares" if lot else None,
        "minInvestment": f"₹{_num(it.get('min_investment')):,.0f}" if _num(it.get("min_investment")) else None,
        "issueSize": f"₹{it['issue_size']} Cr" if it.get("issue_size") else None,
        "gmp": (f"{'+' if gmp_price >= 0 else ''}₹{gmp_price:g}" if gmp_price is not None else None),
        "gmpPercentage": (f"{gmp_pct:+.2f}%" if gmp_pct is not None else None),
        "estListingPrice": f"₹{g['estimated_listing_price']}" if g.get("estimated_listing_price") else None,
        "gmpUpdated": g.get("updated_at_label"),
        "subscriptionTimes": f"{subs:g}x" if subs is not None else None,
        "openDate": it.get("open_date"),
        "closeDate": close,
        "biddingDates": " – ".join(x for x in (_fmt_date(it.get("open_date")), _fmt_date(close)) if x) or None,
        "allotmentDate": _fmt_date(it.get("allotment_date")),
        "listingDate": _fmt_date(it.get("listing_date")),
        "listingReturns": (f"{_num(it.get('listing_gain_percent')):+.2f}%" if _num(it.get("listing_gain_percent")) is not None else None),
        "isLastDay": bool(close and close == date.today().isoformat() and status == "ACTIVE"),
        "url": it.get("web_url"),
        "signal": rating(gmp_pct, subs),
    }


async def _load_live() -> Dict[str, Any]:
    key = os.environ["IPOGURU_API_KEY"]
    r = await client().get(f"{API}/ipos", params={"months": 2}, headers={"X-API-KEY": key}, timeout=15)
    if r.status_code != 200:
        raise RuntimeError(f"IPO API {r.status_code}")
    data = r.json()
    items = [_map_live(i) for i in data.get("data", [])]
    return {"items": items, "source": "live", "as_of": datetime.utcnow().isoformat() + "Z",
            "attribution": {"label": "IPO & GMP data: IPO Guru", "url": "https://www.ipoguru.in"}}


# Free plan allows 10 calls a day: refresh every 2.5 hours (the HTTP layer
# also lets the CDN cache this response for the same period).
IPO_TTL = 9000


async def list_ipos() -> Dict[str, Any]:
    if not os.getenv("IPOGURU_API_KEY"):
        return {"items": [], "source": "unavailable",
                "notice": "Live IPO data is not connected on the server yet."}
    try:
        value, stale = await cache.cached("ipos:live", IPO_TTL, _load_live, max_stale=IPO_TTL)
        return {**value, "stale": stale}
    except Exception as e:
        return {"items": [], "source": "unavailable", "notice": f"Live IPO feed is unavailable right now ({e}). Please try again later."}
