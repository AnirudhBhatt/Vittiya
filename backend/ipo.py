"""IPO calendar with grey-market premium.

Live data: IPO Guru developer API (free plan) when IPOGURU_API_KEY is set.
Attribution to ipoguru.in is required by their terms and is returned in the
payload so the UI can show it.

The free plan allows one call a minute and ten a day, while the app runs on
several short-lived server instances and every deploy clears the edge cache.
So the latest response is kept as one shared snapshot (store.feed_snapshot),
refreshed from the API every three hours, and always shown with the time it
was fetched. If the API refuses and no snapshot exists yet, the API says the
data is unavailable rather than showing anything made up.
"""

from __future__ import annotations

import os
import re
import time
from datetime import date, datetime, timedelta
from typing import Any, Dict, Optional, Tuple
from zoneinfo import ZoneInfo

import cache
import store
from market import client

IST = ZoneInfo("Asia/Kolkata")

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
        "isLastDay": bool(close and close == datetime.now(IST).date().isoformat() and status == "ACTIVE"),
        "url": it.get("web_url"),
        "signal": rating(gmp_pct, subs),
    }


# The shared snapshot is refreshed from the API every 3 hours (at most 8 calls a day, within the free plan's 10);
# each server instance re-reads the snapshot every 10 minutes.
IPO_REFRESH = 3 * 3600
IPO_MEMORY = 600
SNAPSHOT = "ipo_feed"
# After a refusal, no call is made until the provider says it will answer again.
_blocked: Dict[str, Any] = {"until": 0.0, "why": ""}


def _next_midnight_ist() -> float:
    now = datetime.now(IST)
    return (now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).timestamp()


def _refusal(r: Any) -> Tuple[str, float]:
    """What a 429 means: the daily quota (resets at midnight IST) or the per-minute limit."""
    try:
        body = r.json()
    except Exception:
        body = {}
    if "daily" in str(body.get("error", "")).lower() or "daily" in str(body.get("message", "")).lower():
        return f"the free plan's daily limit is used up; it resets at {body.get('resets_at') or 'midnight IST'}", _next_midnight_ist()
    try:
        wait = float(r.headers.get("Retry-After") or 60)
    except ValueError:
        wait = 60.0
    return "the feed's per-minute limit was reached", time.time() + min(max(wait, 5.0), 300.0)


async def _fetch_api() -> Dict[str, Any]:
    if time.time() < _blocked["until"]:
        raise RuntimeError(_blocked["why"])
    key = os.environ["IPOGURU_API_KEY"]
    r = await client().get(f"{API}/ipos", params={"months": 0}, headers={"X-API-KEY": key}, timeout=15)
    if r.status_code == 429:
        why, until = _refusal(r)
        _blocked.update(until=until, why=why)
        raise RuntimeError(why)
    if r.status_code != 200:
        raise RuntimeError(f"the IPO feed answered {r.status_code}")
    data = r.json()
    items = [_map_live(i) for i in data.get("data", [])]
    if not items:
        raise RuntimeError("the IPO feed returned no issues")
    return {"items": items, "source": "live", "as_of": datetime.utcnow().isoformat() + "Z",
            "attribution": {"label": "IPO & GMP data: IPO Guru", "url": "https://www.ipoguru.in"}}


def _refresh_flags(feed: Dict[str, Any]) -> Dict[str, Any]:
    """Status-by-date fields that can change between refreshes."""
    today = datetime.now(IST).date().isoformat()
    for it in feed.get("items", []):
        it["isLastDay"] = bool(it.get("closeDate") == today and it.get("status") == "ACTIVE")
    return feed


def _ago(seconds: float) -> str:
    m = int(seconds // 60)
    return f"{m} min" if m < 90 else f"{m // 60} h {m % 60} min"


async def _load() -> Dict[str, Any]:
    snap = None
    try:
        snap = await store.get_snapshot(SNAPSHOT)
    except Exception:
        snap = None
    if snap and time.time() - snap["saved_at"] < IPO_REFRESH:
        return {**snap["data"], "stale": False}
    try:
        fresh = await _fetch_api()
    except Exception as e:
        if snap:
            # Older than the refresh interval but still the latest the provider gave: say so plainly.
            age = _ago(time.time() - snap["saved_at"])
            return {**snap["data"], "stale": True,
                    "notice": f"Showing IPO data fetched {age} ago: a newer copy could not be fetched because {e}."}
        raise
    try:
        await store.put_snapshot(SNAPSHOT, fresh)
    except Exception:
        pass
    return {**fresh, "stale": False}


async def list_ipos() -> Dict[str, Any]:
    if not os.getenv("IPOGURU_API_KEY"):
        return {"items": [], "source": "unavailable",
                "notice": "Live IPO data is not connected on the server yet."}
    try:
        value, _ = await cache.cached("ipos:live", IPO_MEMORY, _load, max_stale=IPO_REFRESH)
        return _refresh_flags(dict(value))
    except Exception as e:
        return {"items": [], "source": "unavailable",
                "notice": f"The IPO feed is not answering right now because {e}. Live IPO headlines are shown below meanwhile."}
