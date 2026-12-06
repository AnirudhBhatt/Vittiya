"""Every stock listed on NSE (Mainboard and SME), with the latest session's
prices for all of them.

Sources, all free and official:
  * NSE securities lists (EQUITY_L.csv, SME_EQUITY_L.csv): symbol, name, series,
    listing date, ISIN, face value.
  * NIFTY Total Market constituents: industry for the ~750 largest companies.
  * NSE CM bhavcopy: open, high, low, close, previous close, volume, turnover and
    trades for every listed security in the latest trading session.

Lists are refreshed daily and the bhavcopy hourly. Nothing is stored in the
database; live intraday prices for the rows on screen come from market.quotes.
"""

from __future__ import annotations

import csv
import io
import zipfile
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

import cache
from market import client

IST = ZoneInfo("Asia/Kolkata")
UA = {"User-Agent": "Mozilla/5.0", "Accept": "*/*"}
EQUITY_L = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"
SME_L = "https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"
INDUSTRY_L = "https://niftyindices.com/IndexConstituent/ind_niftytotalmarket_list.csv"
BHAV = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d}_F_0000.csv.zip"
EQUITY_SERIES = {"EQ", "BE", "BZ", "SM", "ST"}
SME_SERIES = {"SM", "ST"}


def _rows(text: str) -> List[Dict[str, str]]:
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    return [{(k or "").strip().upper().replace(" ", "_"): (v or "").strip() for k, v in r.items()} for r in reader]


def _num(v: str) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _date(v: str) -> Optional[str]:
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime(v.title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


async def _get(url: str) -> bytes:
    r = await client().get(url, headers=UA, timeout=30, follow_redirects=True)
    if r.status_code != 200:
        raise RuntimeError(f"{url.rsplit('/', 1)[-1]}: HTTP {r.status_code}")
    return r.content


async def _load_master() -> Dict[str, Dict[str, Any]]:
    main = _rows((await _get(EQUITY_L)).decode("utf-8", "replace"))
    sme = _rows((await _get(SME_L)).decode("utf-8", "replace"))
    try:
        ind = _rows((await _get(INDUSTRY_L)).decode("utf-8", "replace"))
    except Exception:
        ind = []
    industry = {r.get("SYMBOL"): r.get("INDUSTRY") for r in ind if r.get("SYMBOL")}
    out: Dict[str, Dict[str, Any]] = {}
    for board, rows in (("Mainboard", main), ("SME", sme)):
        for r in rows:
            sym = r.get("SYMBOL")
            if not sym:
                continue
            out[sym] = {
                "symbol": sym,
                "name": r.get("NAME_OF_COMPANY") or sym,
                "series": r.get("SERIES"),
                "board": board,
                "listed_on": _date(r.get("DATE_OF_LISTING", "")),
                "isin": r.get("ISIN_NUMBER"),
                "face_value": _num(r.get("FACE_VALUE", "")),
                "industry": industry.get(sym),
            }
    if len(out) < 1000:
        raise RuntimeError("NSE securities list looks incomplete")
    return out


async def _load_bhav() -> Dict[str, Any]:
    day = datetime.now(IST).date()
    last_err = "not found"
    for back in range(0, 8):
        d = day - timedelta(days=back)
        if d.weekday() >= 5:
            continue
        try:
            raw = await _get(BHAV.format(d=d.strftime("%Y%m%d")))
        except RuntimeError as e:
            last_err = str(e)
            continue
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            text = z.read(z.namelist()[0]).decode("utf-8", "replace")
        prices: Dict[str, Dict[str, Any]] = {}
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("SctySrs") not in EQUITY_SERIES:
                continue
            close, prev = _num(r.get("ClsPric")), _num(r.get("PrvsClsgPric"))
            prices[r["TckrSymb"]] = {
                "open": _num(r.get("OpnPric")), "high": _num(r.get("HghPric")), "low": _num(r.get("LwPric")),
                "close": close, "prev_close": prev,
                "change_pct": round((close - prev) / prev * 100, 2) if close and prev else None,
                "volume": int(_num(r.get("TtlTradgVol")) or 0),
                "turnover_cr": round((_num(r.get("TtlTrfVal")) or 0) / 1e7, 2),
                "trades": int(_num(r.get("TtlNbOfTxsExctd")) or 0),
                "series": r.get("SctySrs"),
            }
        return {"date": d.isoformat(), "prices": prices}
    raise RuntimeError(f"No NSE bhavcopy in the last week ({last_err})")


async def _data() -> Dict[str, Any]:
    master, _ = await cache.cached("universe:master", 86400, _load_master, max_stale=3 * 86400)
    try:
        bhav, _ = await cache.cached("universe:bhav", 3600, _load_bhav, max_stale=86400)
    except Exception:
        bhav = {"date": None, "prices": {}}
    return {"master": master, "bhav": bhav}


SORTS = {"symbol", "name", "change", "volume", "turnover", "price", "listed"}


async def listing(q: str = "", board: str = "all", industry: str = "", sort: str = "turnover",
                  order: str = "desc", page: int = 1, size: int = 50) -> Dict[str, Any]:
    d = await _data()
    master, prices = d["master"], d["bhav"]["prices"]
    rows = [{**m, **({"last": prices[s]} if s in prices else {})} for s, m in master.items()]

    stats = _breadth(rows)
    industries: Dict[str, int] = {}
    for r in rows:
        if r.get("industry"):
            industries[r["industry"]] = industries.get(r["industry"], 0) + 1

    ql = q.strip().lower()
    if ql:
        rows = [r for r in rows if ql in r["symbol"].lower() or ql in r["name"].lower() or ql == (r.get("isin") or "").lower()]
    if board.lower() in ("mainboard", "sme"):
        rows = [r for r in rows if r["board"].lower() == board.lower()]
    if industry:
        rows = [r for r in rows if r.get("industry") == industry]

    sort = sort if sort in SORTS else "turnover"
    keyf = {
        "symbol": lambda r: r["symbol"], "name": lambda r: r["name"].lower(),
        "change": lambda r: (r.get("last") or {}).get("change_pct"),
        "volume": lambda r: (r.get("last") or {}).get("volume"),
        "turnover": lambda r: (r.get("last") or {}).get("turnover_cr"),
        "price": lambda r: (r.get("last") or {}).get("close"),
        "listed": lambda r: r.get("listed_on"),
    }[sort]
    with_key = [r for r in rows if keyf(r) is not None]
    without = [r for r in rows if keyf(r) is None]
    with_key.sort(key=keyf, reverse=order != "asc")
    rows = with_key + without

    size = max(10, min(size, 100))
    total = len(rows)
    pages = max(1, -(-total // size))
    page = max(1, min(page, pages))
    return {
        "items": rows[(page - 1) * size: page * size],
        "total": total, "page": page, "pages": pages, "size": size,
        "session_date": d["bhav"]["date"],
        "market": stats,
        "industries": sorted(industries.items(), key=lambda kv: -kv[1]),
        "source": "NSE securities lists and bhavcopy",
    }


def _breadth(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    traded = [r for r in rows if (r.get("last") or {}).get("change_pct") is not None]
    adv = sum(1 for r in traded if r["last"]["change_pct"] > 0)
    dec = sum(1 for r in traded if r["last"]["change_pct"] < 0)
    by_change = sorted(traded, key=lambda r: r["last"]["change_pct"])
    liquid = [r for r in by_change if r["last"]["turnover_cr"] >= 1]

    def slim(r):
        return {"symbol": r["symbol"], "name": r["name"], "board": r["board"],
                "close": r["last"]["close"], "change_pct": r["last"]["change_pct"]}

    return {
        "listed": len(rows), "mainboard": sum(1 for r in rows if r["board"] == "Mainboard"),
        "sme": sum(1 for r in rows if r["board"] == "SME"), "traded": len(traded),
        "advancing": adv, "declining": dec, "unchanged": len(traded) - adv - dec,
        "top_gainers": [slim(r) for r in liquid[::-1][:5]],
        "top_losers": [slim(r) for r in liquid[:5]],
    }
