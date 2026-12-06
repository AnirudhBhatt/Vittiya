"""Every listed stock on NSE, BSE and the US exchanges (NASDAQ, NYSE, NYSE American, Cboe),
with the latest session's prices for the Indian ones.

Sources, all free and official:
  India
  * NSE securities lists (EQUITY_L.csv, SME_EQUITY_L.csv): symbol, name, series,
    listing date, ISIN, face value.
  * NIFTY Total Market constituents: industry for the ~750 largest companies.
  * NSE and BSE CM bhavcopies: open, high, low, close, previous close, volume,
    turnover and trades for every security traded in the latest session.
    BSE-only companies are added from the BSE bhavcopy; companies listed on
    both exchanges are matched by ISIN and shown once.
  US
  * NASDAQ Trader symbol directory: every stock listed on NASDAQ, NYSE, NYSE
    American and Cboe (ETFs, warrants, units and test issues excluded). Prices
    for these come from live quotes for the rows on screen.

Lists are refreshed daily, prices hourly. Nothing is stored in the database;
live intraday prices for the rows on screen come from market.quotes.
"""

from __future__ import annotations

import asyncio
import csv
import io
import re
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
NSE_BHAV = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d}_F_0000.csv.zip"
BSE_BHAV = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{d}_F_0000.CSV"
US_NASDAQ = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
US_OTHER = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"
US_EXCHANGE_CODES = {"N": "NYSE", "A": "NYSE American", "P": "NYSE Arca", "Z": "Cboe", "V": "IEX", "M": "NYSE Chicago"}
SKIP_NAME = re.compile(r"\b(warrants?|units?|rights?|notes? due|preferred|depositary shares? (representing|each)|subordinated|debentures?)\b", re.I)
CLEAN_NAME = re.compile(r"\s*[-,]?\s*(Class [A-Z] )?(Common Stock|Ordinary Shares|Common Shares|Class [A-Z] Ordinary Shares)\b.*$", re.I)

NSE_SERIES = {"EQ", "BE", "BZ", "SM", "ST"}
# BSE groups for equities (F, G and IF are debt and government securities); M* are SME.
BSE_GROUPS = {"A", "B", "T", "X", "XT", "Z", "M", "MT", "MS", "P", "R", "W", "Y", "ZP"}
BSE_SME = {"M", "MT", "MS"}

MARKETS = ("india", "us")
EXCHANGE_FILTERS = {
    "india": ["all", "NSE", "BSE", "SME"],
    "us": ["all", "NASDAQ", "NYSE", "NYSE American", "Cboe"],
}


# ---------------------------------------------------------------- helpers
def _rows(text: str) -> List[Dict[str, str]]:
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    return [{(k or "").strip().upper().replace(" ", "_"): (v or "").strip() for k, v in r.items()} for r in reader]


def _num(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        return float(str(v).replace("$", "").replace(",", "").replace("%", "").strip())
    except ValueError:
        return None


def _date(v: str) -> Optional[str]:
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime(v.title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


async def _get(url: str, headers: Optional[Dict[str, str]] = None) -> bytes:
    r = await client().get(url, headers=headers or UA, timeout=40, follow_redirects=True)
    if r.status_code != 200:
        raise RuntimeError(f"{url.split('?')[0].rsplit('/', 1)[-1]}: HTTP {r.status_code}")
    return r.content


def _sessions(back: int = 8):
    day = datetime.now(IST).date()
    for i in range(back):
        d = day - timedelta(days=i)
        if d.weekday() < 5:
            yield d


def _bhav_rows(text: str, allowed: set) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("SctySrs") not in allowed:
            continue
        close, prev = _num(r.get("ClsPric")), _num(r.get("PrvsClsgPric"))
        out[r["TckrSymb"]] = {
            "isin": r.get("ISIN"), "name": r.get("FinInstrmNm"), "series": r.get("SctySrs"),
            "open": _num(r.get("OpnPric")), "high": _num(r.get("HghPric")), "low": _num(r.get("LwPric")),
            "close": close, "prev_close": prev,
            "change_pct": round((close - prev) / prev * 100, 2) if close and prev else None,
            "volume": int(_num(r.get("TtlTradgVol")) or 0),
            "turnover": round((_num(r.get("TtlTrfVal")) or 0) / 1e7, 2),  # ₹ crore
            "trades": int(_num(r.get("TtlNbOfTxsExctd")) or 0),
        }
    return out


# ------------------------------------------------------------------ india
async def _load_nse_master() -> Dict[str, Dict[str, Any]]:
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
            if sym:
                out[sym] = {
                    "symbol": sym, "name": r.get("NAME_OF_COMPANY") or sym, "board": board,
                    "listed_on": _date(r.get("DATE_OF_LISTING", "")), "isin": r.get("ISIN_NUMBER"),
                    "face_value": _num(r.get("FACE_VALUE")), "industry": industry.get(sym),
                }
    if len(out) < 1000:
        raise RuntimeError("NSE securities list looks incomplete")
    return out


async def _load_nse_bhav() -> Dict[str, Any]:
    last = "not found"
    for d in _sessions():
        try:
            raw = await _get(NSE_BHAV.format(d=d.strftime("%Y%m%d")))
        except RuntimeError as e:
            last = str(e)
            continue
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            text = z.read(z.namelist()[0]).decode("utf-8", "replace")
        return {"date": d.isoformat(), "prices": _bhav_rows(text, NSE_SERIES)}
    raise RuntimeError(f"No NSE bhavcopy in the last week ({last})")


async def _load_bse_bhav() -> Dict[str, Any]:
    last = "not found"
    for d in _sessions():
        try:
            raw = await _get(BSE_BHAV.format(d=d.strftime("%Y%m%d")),
                             {**UA, "Referer": "https://www.bseindia.com/"})
        except RuntimeError as e:
            last = str(e)
            continue
        text = raw.decode("utf-8", "replace")
        if not text.startswith("TradDt"):
            last = "unexpected response"
            continue
        return {"date": d.isoformat(), "prices": _bhav_rows(text, BSE_GROUPS)}
    raise RuntimeError(f"No BSE bhavcopy in the last week ({last})")


async def _india() -> Dict[str, Any]:
    async def opt(key, ttl, loader, stale):
        try:
            return (await cache.cached(key, ttl, loader, max_stale=stale))[0]
        except Exception:
            return {"date": None, "prices": {}}

    master, _ = await cache.cached("universe:nse:master", 86400, _load_nse_master, max_stale=3 * 86400)
    nse, bse = await asyncio.gather(opt("universe:nse:bhav", 3600, _load_nse_bhav, 86400),
                                    opt("universe:bse:bhav", 3600, _load_bse_bhav, 86400))
    bse_by_isin = {v["isin"]: (k, v) for k, v in bse["prices"].items() if v.get("isin")}

    rows: List[Dict[str, Any]] = []
    seen_isin = set()
    for sym, m in master.items():
        last = nse["prices"].get(sym)
        exchanges = ["NSE"]
        if m.get("isin") in bse_by_isin:
            exchanges.append("BSE")
            if not last:
                last = bse_by_isin[m["isin"]][1]
        seen_isin.add(m.get("isin"))
        rows.append({**m, "market": "india", "exchange": " · ".join(exchanges), "exchanges": exchanges,
                     "currency": "INR", "quote_symbol": sym, "last": _slim(last)})
    for code, v in bse["prices"].items():
        if v.get("isin") in seen_isin:
            continue
        rows.append({
            "symbol": code, "name": (v.get("name") or code).title(), "board": "SME" if v["series"] in BSE_SME else "Mainboard",
            "listed_on": None, "isin": v.get("isin"), "face_value": None, "industry": None,
            "market": "india", "exchange": "BSE", "exchanges": ["BSE"], "currency": "INR",
            "quote_symbol": f"{code}.BO", "last": _slim(v),
        })
    return {"rows": rows, "session_date": nse["date"] or bse["date"], "turnover_unit": "₹ Cr",
            "source": "NSE securities lists, NSE and BSE bhavcopies"}


def _slim(v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not v:
        return None
    return {k: v.get(k) for k in ("open", "high", "low", "close", "prev_close", "change_pct", "volume", "turnover", "trades")}


# --------------------------------------------------------------------- us
async def _load_us() -> Dict[str, Any]:
    nasdaq, other = await asyncio.gather(_get(US_NASDAQ), _get(US_OTHER))
    rows: List[Dict[str, Any]] = []
    seen = set()

    def add(sym: str, name: str, exchange: str):
        if not sym or "$" in sym or sym in seen or SKIP_NAME.search(name):
            return
        seen.add(sym)
        rows.append({
            "symbol": sym, "name": CLEAN_NAME.sub("", re.split(r"\s+-\s+", name)[0]).strip(" ,-") or sym, "board": "Mainboard",
            "listed_on": None, "isin": None, "face_value": None, "industry": None,
            "market": "us", "exchange": exchange, "exchanges": [exchange], "currency": "USD",
            "quote_symbol": f"{sym}.US", "last": None,
        })

    for line in nasdaq.decode("utf-8", "replace").splitlines()[1:]:
        f = line.split("|")
        if len(f) >= 8 and f[3] == "N" and f[6] == "N":  # not a test issue, not an ETF
            add(f[0], f[1], "NASDAQ")
    for line in other.decode("utf-8", "replace").splitlines()[1:]:
        f = line.split("|")
        if len(f) >= 8 and f[4] == "N" and f[6] == "N":
            add(f[0], f[1], US_EXCHANGE_CODES.get(f[2], "Other US"))
    if len(rows) < 3000:
        raise RuntimeError("US stock list looks incomplete")
    return {"rows": rows, "session_date": None, "turnover_unit": "$ M",
            "source": "NASDAQ Trader symbol directory (all US-listed stocks); prices are live quotes"}


async def _market(market: str) -> Dict[str, Any]:
    if market == "us":
        return (await cache.cached("universe:us", 6 * 3600, _load_us, max_stale=3 * 86400))[0]
    return await _india()


# ---------------------------------------------------------------- listing
SORTS = {"symbol", "name", "change", "volume", "turnover", "price", "listed", "mcap"}


async def listing(q: str = "", market: str = "india", exchange: str = "all", industry: str = "",
                  sort: str = "turnover", order: str = "desc", page: int = 1, size: int = 50,
                  board: str = "all") -> Dict[str, Any]:
    market = market if market in MARKETS else "india"
    data = await _market(market)
    rows = data["rows"]

    stats = _breadth(rows)
    industries: Dict[str, int] = {}
    for r in rows:
        if r.get("industry"):
            industries[r["industry"]] = industries.get(r["industry"], 0) + 1

    # backwards compatibility with the earlier board filter
    if exchange == "all" and board.lower() == "sme":
        exchange = "SME"
    ql = q.strip().lower()
    if ql:
        rows = [r for r in rows if ql in r["symbol"].lower() or ql in r["name"].lower() or ql == (r.get("isin") or "").lower()]
    if exchange == "SME":
        rows = [r for r in rows if r["board"] == "SME"]
    elif exchange != "all":
        rows = [r for r in rows if exchange in r["exchanges"]]
    if industry:
        rows = [r for r in rows if r.get("industry") == industry]

    sort = sort if sort in SORTS else "turnover"
    keyf = {
        "symbol": lambda r: r["symbol"], "name": lambda r: r["name"].lower(),
        "change": lambda r: (r.get("last") or {}).get("change_pct"),
        "volume": lambda r: (r.get("last") or {}).get("volume"),
        "turnover": lambda r: (r.get("last") or {}).get("turnover"),
        "price": lambda r: (r.get("last") or {}).get("close"),
        "listed": lambda r: str(r.get("listed_on")) if r.get("listed_on") else None,
        "mcap": lambda r: r.get("market_cap"),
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
        "market_key": market, "exchanges": EXCHANGE_FILTERS[market],
        "session_date": data["session_date"], "turnover_unit": data["turnover_unit"],
        "market": stats,
        "industries": sorted(industries.items(), key=lambda kv: -kv[1]),
        "source": data["source"],
    }


def _breadth(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    traded = [r for r in rows if (r.get("last") or {}).get("change_pct") is not None and (r["last"].get("volume") or 0) > 0]
    adv = sum(1 for r in traded if r["last"]["change_pct"] > 0)
    dec = sum(1 for r in traded if r["last"]["change_pct"] < 0)
    by_change = sorted(traded, key=lambda r: r["last"]["change_pct"])
    floor = 1 if rows and rows[0]["currency"] == "INR" else 5  # ₹1 Cr or $5 M traded
    liquid = [r for r in by_change if (r["last"].get("turnover") or 0) >= floor]
    by_exchange: Dict[str, int] = {}
    for r in rows:
        for e in r["exchanges"]:
            by_exchange[e] = by_exchange.get(e, 0) + 1

    def slim(r):
        return {"symbol": r["symbol"], "quote_symbol": r["quote_symbol"], "name": r["name"], "board": r["board"],
                "close": r["last"]["close"], "change_pct": r["last"]["change_pct"]}

    return {
        "listed": len(rows), "by_exchange": by_exchange,
        "mainboard": sum(1 for r in rows if r["board"] == "Mainboard"),
        "sme": sum(1 for r in rows if r["board"] == "SME"), "traded": len(traded),
        "advancing": adv, "declining": dec, "unchanged": len(traded) - adv - dec,
        "top_gainers": [slim(r) for r in liquid[::-1][:5]],
        "top_losers": [slim(r) for r in liquid[:5]],
    }
