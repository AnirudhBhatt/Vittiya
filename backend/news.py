"""Live news ingestion and analysis.

Pipeline: fetch RSS feeds in parallel -> normalise -> de-duplicate (URL hash and
title token Jaccard >= 0.6) -> lexicon sentiment -> category / scope tagging ->
1st/2nd/3rd-order effects from the causal graph -> cached for a few minutes.
"""

from __future__ import annotations

import asyncio
import hashlib
import html
import re
import time
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Optional
from urllib.parse import quote_plus

import cache
import causal
from market import client

GN = "https://news.google.com/rss/search?q={q}&hl=en-IN&gl=IN&ceid=IN:en"

FEEDS: List[Dict[str, str]] = [
    {"url": "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", "source": "Economic Times", "hint": ""},
    {"url": "https://www.moneycontrol.com/rss/latestnews.xml", "source": "Moneycontrol", "hint": ""},
    {"url": "https://www.livemint.com/rss/markets", "source": "Mint", "hint": ""},
    {"url": "https://feeds.feedburner.com/ndtvprofit-latest", "source": "NDTV Profit", "hint": ""},
    {"url": GN.format(q=quote_plus("RBI OR inflation OR GDP India economy when:2d")), "source": "", "hint": "Policy"},
    {"url": GN.format(q=quote_plus("crude oil OR OPEC OR Red Sea OR Middle East markets when:2d")), "source": "", "hint": "Geopolitics"},
    {"url": GN.format(q=quote_plus("Wall Street OR Fed OR global markets OR tariffs when:2d")), "source": "", "hint": "Global Issues"},
    {"url": GN.format(q=quote_plus("supply chain OR semiconductor OR shipping India when:3d")), "source": "", "hint": "Supply Chain"},
    {"url": GN.format(q=quote_plus("monsoon OR kharif OR rabi OR farmers India when:3d")), "source": "", "hint": "Agriculture"},
    {"url": GN.format(q=quote_plus("TCS OR Infosys OR Indian IT sector when:3d")), "source": "", "hint": "IT & Tech"},
    {"url": GN.format(q=quote_plus("SEBI OR fraud OR scam OR ED raid company India when:3d")), "source": "", "hint": "Scams & Governance"},
    {"url": GN.format(q=quote_plus("IPO GMP subscription India when:3d")), "source": "", "hint": "IPO"},
]

# Compact finance sentiment lexicon (inspired by Loughran-McDonald word lists)
POSITIVE = {
    "gain", "gains", "rise", "rises", "rising", "rally", "rallies", "surge", "surges", "jump", "jumps", "soar",
    "record", "high", "beat", "beats", "strong", "growth", "profit", "upgrade", "upgrades", "bullish", "boost",
    "expands", "expansion", "recovery", "rebound", "optimism", "approval", "approves", "bags",
    "inflow", "inflows", "outperform", "positive", "eases", "easing", "stimulus",
    "dividend", "bonus", "upside", "robust", "accelerates", "improves", "improved", "higher", "best", "deal",
}
NEGATIVE = {
    "fall", "falls", "drop", "drops", "decline", "declines", "slump", "plunge", "plunges", "crash", "loss", "losses",
    "weak", "miss", "misses", "downgrade", "downgrades", "bearish", "cut", "cuts", "slowdown", "recession", "fear",
    "fears", "risk", "risks", "war", "attack", "strike", "sanction", "sanctions", "tariff", "tariffs", "outflow",
    "outflows", "fraud", "scam", "probe", "raid", "default", "debt", "inflation", "lower", "worst", "selloff",
    "sell-off", "volatile", "volatility", "concern", "concerns", "warning", "penalty", "ban", "shortage", "deficit",
    "slips", "slide", "slides", "tumble", "tumbles", "pressure", "layoffs", "halt", "crisis", "tension", "tensions",
}
INTENSIFIERS = {"sharply", "biggest", "record", "massive", "steep", "worst", "crash", "plunge", "soar", "surge"}

CATEGORY_RULES = [
    ("Scams & Governance", r"\bfraud|\bscams?\b|\bprobe|\bed raids?\b|\bcbi\b|sebi (order|bars|penal)|insider trading|money laundering|governance"),
    ("IPO", r"\bipos?\b|\bgmp\b|listing gains|\bsubscribed|anchor investors|\bdrhp\b"),
    ("Geopolitics", r"\bwars?\b|\biran|\bisrael|\brussia|\bukraine|red sea|houthi|middle east|\bmissile|\bsanction|geopolit|\bborder"),
    ("Policy", r"\brbi\b|\brepo\b|\bmpc\b|\bbudget|\bgst\b|finance minist|\bsebi\b|\bpolicy|\bcpi\b|inflation|\bgdp\b|\bfiscal"),
    ("Supply Chain", r"supply chain|semiconductor|\bchips?\b|\bshipping|\bfreight|\bports?\b|\bcontainer|logistics"),
    ("Agriculture", r"monsoon|kharif|\brabi\b|\bfarmers?\b|\bcrops?\b|\bmsp\b|fertili[sz]er|\bwheat|\brice\b|\bsugar"),
    ("IT & Tech", r"\bit (sector|stocks|services)|\btcs\b|infosys|wipro|\bhcl|tech mahindra|software|\bai\b|\bcloud|startup"),
    ("Energy", r"\bcrude|\boil\b|\bopec|\bbrent|natural gas|\bpower\b|\bcoal\b|renewable|\bsolar"),
    ("Banking", r"\bbanks?\b|\bbanking|\bnbfcs?\b|\bcredit\b|\bloans?\b|\bdeposits?\b|\bnpas?\b"),
    ("Global Issues", r"\bfed\b|wall street|\bnasdaq|\bdow\b|s&p|\btreasury|\bchina|\bglobal|\btariffs?\b|\beurope|\bjapan"),
]
INDIA_RX = r"\bindia|\bnifty|\bsensex|\brbi\b|\bsebi\b|\bnse\b|\bbse\b|\brupee|\bmumbai|\bdelhi|₹|\bcrore|\blakh|\brs\.? ?\d"
GLOBAL_RX = r"\bglobal|\bus\b|\bu\.s\.|\bfed\b|\bchina|\beurope|wall street|\bopec|\bworld|\bjapan|\buk\b|\brussia|middle east|\bdollar"

_TAG = re.compile(r"<[^>]+>")


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(_TAG.sub(" ", text or ""))).strip()


def _tokens(title: str) -> set:
    return {w for w in re.findall(r"[a-z0-9]+", title.lower()) if len(w) > 2}


def sentiment(text: str) -> Dict[str, Any]:
    words = re.findall(r"[a-z\-]+", text.lower())
    pos = sum(1 for w in words if w in POSITIVE)
    neg = sum(1 for w in words if w in NEGATIVE)
    boost = 1.0 + 0.25 * sum(1 for w in words if w in INTENSIFIERS)
    raw = (pos - neg) / (pos + neg + 1.5)
    score = int(max(-100, min(100, round(raw * 100 * boost))))
    if score >= 45:
        label = "BULLISH"
    elif score >= 15:
        label = "MILDLY BULLISH"
    elif score <= -45:
        label = "BEARISH"
    elif score <= -15:
        label = "MILDLY BEARISH"
    else:
        label = "NEUTRAL"
    return {"score": score, "label": label, "pos_hits": pos, "neg_hits": neg}


def categorize(text: str, hint: str) -> str:
    t = text.lower()
    for cat, rx in CATEGORY_RULES:
        if re.search(rx, t):
            return cat
    return hint or "Markets"


def scope_of(text: str) -> str:
    t = text.lower()
    india = bool(re.search(INDIA_RX, t))
    world = bool(re.search(GLOBAL_RX, t))
    if india and world:
        return "Glocal"
    if world:
        return "Global"
    return "Local (India)"


def _parse_time(s: str) -> Optional[int]:
    try:
        return int(parsedate_to_datetime(s).timestamp())
    except Exception:
        return None


def _parse_feed(xml_text: str, feed: Dict[str, str]) -> List[Dict[str, Any]]:
    out = []
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return out
    for item in root.iter("item"):
        title = _clean(item.findtext("title") or "")
        link = (item.findtext("link") or "").strip()
        desc = _clean(item.findtext("description") or "")
        pub = _parse_time(item.findtext("pubDate") or "")
        source = feed["source"]
        src_el = item.find("source")
        if src_el is not None and src_el.text:
            source = src_el.text.strip()
        # Google News titles end with " - Publisher"
        if not feed["source"] and " - " in title:
            title, _, pub_name = title.rpartition(" - ")
            source = source or pub_name
        if not feed["source"]:
            desc = ""  # Google News descriptions only repeat the headline as HTML
        if not title or not link:
            continue
        out.append({"title": title, "link": link, "summary": desc[:400], "source": source or "News",
                    "published": pub, "hint": feed["hint"]})
    return out


async def _fetch_feed(feed: Dict[str, str]) -> List[Dict[str, Any]]:
    try:
        r = await client().get(feed["url"], headers={"Accept": "application/rss+xml,application/xml,text/xml"})
        if r.status_code != 200:
            return []
        return _parse_feed(r.text, feed)
    except Exception:
        return []


def analyse(item: Dict[str, Any]) -> Dict[str, Any]:
    text = f"{item['title']}. {item.get('summary', '')}"
    s = sentiment(text)
    effects = causal.sectors_for_text(text)
    category = categorize(text, item.get("hint", ""))
    severity = "LOW"
    if abs(s["score"]) >= 50 or (effects and len(effects.get("sectors", [])) >= 3):
        severity = "HIGH"
    elif abs(s["score"]) >= 20 or effects:
        severity = "MEDIUM"
    uid = hashlib.sha1(item["link"].encode()).hexdigest()[:16]
    connection = None
    if effects:
        parts = []
        if effects.get("winners"):
            parts.append(f"tailwind for {', '.join(effects['winners'])}")
        if effects.get("losers"):
            parts.append(f"headwind for {', '.join(effects['losers'])}")
        connection = ("Causal read-through: " + "; ".join(parts)) if parts else None
    return {
        "id": uid,
        "title": item["title"],
        "summary": item.get("summary") or "",
        "link": item["link"],
        "source": item["source"],
        "published": item.get("published"),
        "category": category,
        "scope": scope_of(text),
        "impactSeverity": severity,
        "sentimentScore": s["score"],
        "sentimentLabel": s["label"],
        "firstOrder": effects.get("first") if effects else None,
        "secondOrder": effects.get("second") if effects else None,
        "thirdOrder": effects.get("third") if effects else None,
        "affectedSectors": effects.get("sectors", []) if effects else [],
        "relatedStocks": effects.get("stocks", []) if effects else [],
        "connectionSummary": connection,
    }


def dedupe(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen_links = set()
    kept: List[Dict[str, Any]] = []
    kept_tokens: List[set] = []
    for it in sorted(items, key=lambda x: -(x.get("published") or 0)):
        link_key = it["link"].split("?")[0]
        if link_key in seen_links:
            continue
        toks = _tokens(it["title"])
        dup = False
        for other in kept_tokens:
            inter = len(toks & other)
            union = len(toks | other) or 1
            if inter / union >= 0.6:
                dup = True
                break
        if dup:
            continue
        seen_links.add(link_key)
        kept.append(it)
        kept_tokens.append(toks)
    return kept


async def _load_all() -> List[Dict[str, Any]]:
    batches = await asyncio.gather(*(_fetch_feed(f) for f in FEEDS))
    raw = [it for b in batches for it in b]
    if not raw:
        raise RuntimeError("All news feeds failed")
    cutoff = time.time() - 4 * 86400
    raw = [it for it in raw if (it.get("published") or time.time()) >= cutoff]
    return [analyse(it) for it in dedupe(raw)]


async def latest(category: str = "ALL", scope: str = "ALL", limit: int = 60) -> Dict[str, Any]:
    items, stale = await cache.cached("news:all", 300, _load_all)
    res = items
    if category and category != "ALL":
        res = [i for i in res if i["category"] == category]
    if scope and scope != "ALL":
        res = [i for i in res if i["scope"] == scope]
    cats: Dict[str, int] = {}
    for i in items:
        cats[i["category"]] = cats.get(i["category"], 0) + 1
    avg = round(sum(i["sentimentScore"] for i in items) / len(items), 1) if items else 0
    return {
        "items": res[:limit],
        "total": len(items),
        "categories": cats,
        "market_mood": avg,
        "stale": stale,
        "as_of": int((cache.peek("news:all") or (time.time(), None))[0]),
    }


async def search(query: str, limit: int = 12) -> Dict[str, Any]:
    q = query.strip()
    if not q:
        return {"items": []}
    feed = {"url": GN.format(q=quote_plus(f"{q} when:14d")), "source": "", "hint": ""}

    async def load():
        items = await _fetch_feed(feed)
        if not items:
            raise RuntimeError("no results")
        return [analyse(i) for i in dedupe(items)]

    try:
        items, stale = await cache.cached(f"news:q:{q.lower()}", 600, load)
    except Exception:
        items, stale = [], False
    return {"items": items[:limit], "stale": stale, "query": q}
