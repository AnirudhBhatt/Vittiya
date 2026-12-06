"""Instrument catalogue and symbol normalisation for Yahoo Finance."""

from __future__ import annotations

import re
from typing import Dict, List, Optional

# Short aliases used across the UI -> Yahoo Finance symbols
ALIASES: Dict[str, str] = {
    # Indian indices
    "NIFTY": "^NSEI", "NIFTY50": "^NSEI", "NSEI": "^NSEI",
    "SENSEX": "^BSESN", "BSESN": "^BSESN",
    "BANKNIFTY": "^NSEBANK", "NIFTYBANK": "^NSEBANK", "NSEBANK": "^NSEBANK",
    "FINNIFTY": "NIFTY_FIN_SERVICE.NS",
    "MIDCPNIFTY": "NIFTY_MID_SELECT.NS", "MIDCAPNIFTY": "NIFTY_MID_SELECT.NS",
    "NIFTYMIDCAP": "^NSEMDCP50", "NIFTYIT": "^CNXIT", "INDIAVIX": "^INDIAVIX",
    # Global indices
    "SP500": "^GSPC", "SANDP500": "^GSPC", "GSPC": "^GSPC", "SPX": "^GSPC",
    "NASDAQ": "^IXIC", "NASDAQCOMP": "^IXIC", "IXIC": "^IXIC",
    "DOW": "^DJI", "DOWJONES": "^DJI", "DJI": "^DJI",
    "FTSE": "^FTSE", "FTSE100": "^FTSE",
    "NIKKEI": "^N225", "NIKKEI225": "^N225", "N225": "^N225",
    "DAX": "^GDAXI", "HANGSENG": "^HSI", "HSI": "^HSI", "SHANGHAI": "000001.SS",
    "CAC40": "^FCHI", "KOSPI": "^KS11", "ASX200": "^AXJO", "TSX": "^GSPTSE",
    "BOVESPA": "^BVSP", "TAIEX": "^TWII", "STI": "^STI",
    # Commodities
    "BRENT": "BZ=F", "BRENTCRUDE": "BZ=F", "UKOIL": "BZ=F",
    "WTI": "CL=F", "CRUDEOIL": "CL=F", "WTICRUDE": "CL=F",
    "GOLD": "GC=F", "GOLDSPOT": "GC=F", "XAUUSD": "GC=F",
    "SILVER": "SI=F", "XAGUSD": "SI=F",
    "NATURALGAS": "NG=F", "NATGAS": "NG=F",
    "COPPER": "HG=F", "PLATINUM": "PL=F", "ALUMINIUM": "ALI=F", "ALUMINUM": "ALI=F",
    "WHEAT": "ZW=F", "CORN": "ZC=F", "SOYBEAN": "ZS=F", "COTTON": "CT=F", "SUGAR": "SB=F", "COFFEE": "KC=F",
    # FX
    "USDINR": "INR=X", "EURINR": "EURINR=X", "GBPINR": "GBPINR=X", "JPYINR": "JPYINR=X",
    "AEDINR": "AEDINR=X", "SGDINR": "SGDINR=X", "AUDINR": "AUDINR=X", "CADINR": "CADINR=X",
    "CHFINR": "CHFINR=X", "CNYINR": "CNYINR=X", "DXY": "DX-Y.NYB", "DOLLARINDEX": "DX-Y.NYB",
    # Renamed / commonly searched Indian equities
    "ZOMATO": "ETERNAL.NS", "ETERNAL": "ETERNAL.NS", "TATAMOTORS": "TMPV.NS",
}

US_TICKERS = {
    "AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "GOOG", "META", "NFLX", "AMD", "INTC", "ORCL",
    "IBM", "JPM", "BAC", "V", "MA", "WMT", "KO", "PEP", "DIS", "BA", "UBER", "COIN", "PLTR", "AVGO",
}

# Instruments shown in the header strip
TICKER_STRIP: List[Dict[str, str]] = [
    {"key": "NIFTY", "label": "NIFTY 50", "yf": "^NSEI", "fmt": "inr_index", "venue": "NSE"},
    {"key": "SENSEX", "label": "SENSEX", "yf": "^BSESN", "fmt": "inr_index", "venue": "NSE"},
    {"key": "BANKNIFTY", "label": "BANK NIFTY", "yf": "^NSEBANK", "fmt": "inr_index", "venue": "NSE"},
    {"key": "MIDCPNIFTY", "label": "MIDCAP SELECT", "yf": "NIFTY_MID_SELECT.NS", "fmt": "inr_index", "venue": "NSE"},
    {"key": "SP500", "label": "S&P 500", "yf": "^GSPC", "fmt": "index", "venue": "NYSE"},
    {"key": "NASDAQ", "label": "NASDAQ", "yf": "^IXIC", "fmt": "index", "venue": "NYSE"},
    {"key": "FTSE", "label": "FTSE 100", "yf": "^FTSE", "fmt": "index", "venue": "LSE"},
    {"key": "NIKKEI", "label": "NIKKEI 225", "yf": "^N225", "fmt": "index", "venue": "TSE"},
    {"key": "BRENT", "label": "BRENT CRUDE", "yf": "BZ=F", "fmt": "usd_bbl", "venue": "FUT"},
    {"key": "GOLD", "label": "GOLD", "yf": "GC=F", "fmt": "usd_oz", "venue": "FUT"},
    {"key": "USDINR", "label": "USD/INR", "yf": "INR=X", "fmt": "inr_fx", "venue": "FX"},
]

COMMODITIES: List[Dict[str, object]] = [
    {"id": "brent", "name": "Brent Crude Oil", "yf": "BZ=F", "unit": "USD / bbl", "category": "Energy",
     "exposure": ["Oil Marketing Cos", "Aviation", "Paints & Chemicals"]},
    {"id": "wti", "name": "WTI Crude Oil", "yf": "CL=F", "unit": "USD / bbl", "category": "Energy",
     "exposure": ["Refiners", "Logistics", "Petrochemicals"]},
    {"id": "natgas", "name": "Natural Gas", "yf": "NG=F", "unit": "USD / MMBtu", "category": "Energy",
     "exposure": ["Fertilizers", "City Gas Distribution", "Power"]},
    {"id": "gold", "name": "Gold", "yf": "GC=F", "unit": "USD / oz", "category": "Precious Metals",
     "exposure": ["Jewellery Retail", "Gold Loan NBFCs", "Central Bank Reserves"]},
    {"id": "silver", "name": "Silver", "yf": "SI=F", "unit": "USD / oz", "category": "Precious Metals",
     "exposure": ["Solar PV", "Electronics", "Jewellery"]},
    {"id": "platinum", "name": "Platinum", "yf": "PL=F", "unit": "USD / oz", "category": "Precious Metals",
     "exposure": ["Auto Catalysts", "Hydrogen Electrolysers"]},
    {"id": "copper", "name": "Copper", "yf": "HG=F", "unit": "USD / lb", "category": "Industrial Metals",
     "exposure": ["Power Cables", "EV & Grid Capex", "Construction"]},
    {"id": "aluminium", "name": "Aluminium", "yf": "ALI=F", "unit": "USD / t", "category": "Industrial Metals",
     "exposure": ["Auto Components", "Packaging", "Power Transmission"]},
    {"id": "wheat", "name": "Wheat", "yf": "ZW=F", "unit": "USc / bu", "category": "Agriculture",
     "exposure": ["FMCG Foods", "Food Inflation (CPI)"]},
    {"id": "sugar", "name": "Sugar #11", "yf": "SB=F", "unit": "USc / lb", "category": "Agriculture",
     "exposure": ["Sugar Mills", "Ethanol Blending", "Beverages"]},
    {"id": "cotton", "name": "Cotton", "yf": "CT=F", "unit": "USc / lb", "category": "Agriculture",
     "exposure": ["Textiles", "Apparel Exporters"]},
    {"id": "coffee", "name": "Coffee", "yf": "KC=F", "unit": "USc / lb", "category": "Agriculture",
     "exposure": ["Plantations", "QSR & Beverages"]},
]

FX_PAIRS: List[Dict[str, str]] = [
    {"code": "USD", "name": "US Dollar", "yf": "INR=X", "flag": "🇺🇸"},
    {"code": "EUR", "name": "Euro", "yf": "EURINR=X", "flag": "🇪🇺"},
    {"code": "GBP", "name": "British Pound", "yf": "GBPINR=X", "flag": "🇬🇧"},
    {"code": "AED", "name": "UAE Dirham", "yf": "AEDINR=X", "flag": "🇦🇪"},
    {"code": "JPY", "name": "Japanese Yen", "yf": "JPYINR=X", "flag": "🇯🇵"},
    {"code": "SGD", "name": "Singapore Dollar", "yf": "SGDINR=X", "flag": "🇸🇬"},
    {"code": "AUD", "name": "Australian Dollar", "yf": "AUDINR=X", "flag": "🇦🇺"},
    {"code": "CAD", "name": "Canadian Dollar", "yf": "CADINR=X", "flag": "🇨🇦"},
    {"code": "CHF", "name": "Swiss Franc", "yf": "CHFINR=X", "flag": "🇨🇭"},
    {"code": "CNY", "name": "Chinese Yuan", "yf": "CNYINR=X", "flag": "🇨🇳"},
]

# Benchmark index for each country on the risk map
COUNTRY_INDICES: Dict[str, str] = {
    "IN": "^NSEI", "US": "^GSPC", "GB": "^FTSE", "JP": "^N225", "DE": "^GDAXI", "FR": "^FCHI",
    "CN": "000001.SS", "HK": "^HSI", "KR": "^KS11", "AU": "^AXJO", "CA": "^GSPTSE", "BR": "^BVSP",
    "TW": "^TWII", "SG": "^STI", "SA": "^TASI.SR", "ZA": "^J203.JO", "ID": "^JKSE",
    "MX": "^MXX", "IL": "^TA125.TA",
}

# Nifty 50 constituents (used for gainers / losers / sector breadth)
NIFTY50: List[Dict[str, str]] = [
    {"s": "RELIANCE", "n": "Reliance Industries", "sec": "Energy"},
    {"s": "HDFCBANK", "n": "HDFC Bank", "sec": "Banking"},
    {"s": "ICICIBANK", "n": "ICICI Bank", "sec": "Banking"},
    {"s": "INFY", "n": "Infosys", "sec": "IT"},
    {"s": "TCS", "n": "Tata Consultancy Services", "sec": "IT"},
    {"s": "BHARTIARTL", "n": "Bharti Airtel", "sec": "Telecom"},
    {"s": "LT", "n": "Larsen & Toubro", "sec": "Infrastructure"},
    {"s": "ITC", "n": "ITC", "sec": "FMCG"},
    {"s": "SBIN", "n": "State Bank of India", "sec": "Banking"},
    {"s": "AXISBANK", "n": "Axis Bank", "sec": "Banking"},
    {"s": "KOTAKBANK", "n": "Kotak Mahindra Bank", "sec": "Banking"},
    {"s": "HINDUNILVR", "n": "Hindustan Unilever", "sec": "FMCG"},
    {"s": "BAJFINANCE", "n": "Bajaj Finance", "sec": "Financial Services"},
    {"s": "M&M", "n": "Mahindra & Mahindra", "sec": "Auto"},
    {"s": "MARUTI", "n": "Maruti Suzuki", "sec": "Auto"},
    {"s": "SUNPHARMA", "n": "Sun Pharma", "sec": "Pharma"},
    {"s": "HCLTECH", "n": "HCL Technologies", "sec": "IT"},
    {"s": "NTPC", "n": "NTPC", "sec": "Power"},
    {"s": "TATASTEEL", "n": "Tata Steel", "sec": "Metals"},
    {"s": "ULTRACEMCO", "n": "UltraTech Cement", "sec": "Cement"},
    {"s": "TITAN", "n": "Titan Company", "sec": "Consumer"},
    {"s": "POWERGRID", "n": "Power Grid", "sec": "Power"},
    {"s": "ASIANPAINT", "n": "Asian Paints", "sec": "Consumer"},
    {"s": "ETERNAL", "n": "Eternal (Zomato)", "sec": "Consumer Tech"},
    {"s": "ONGC", "n": "ONGC", "sec": "Energy"},
    {"s": "ADANIPORTS", "n": "Adani Ports", "sec": "Infrastructure"},
    {"s": "BAJAJFINSV", "n": "Bajaj Finserv", "sec": "Financial Services"},
    {"s": "WIPRO", "n": "Wipro", "sec": "IT"},
    {"s": "COALINDIA", "n": "Coal India", "sec": "Energy"},
    {"s": "NESTLEIND", "n": "Nestle India", "sec": "FMCG"},
    {"s": "JSWSTEEL", "n": "JSW Steel", "sec": "Metals"},
    {"s": "HINDALCO", "n": "Hindalco", "sec": "Metals"},
    {"s": "TECHM", "n": "Tech Mahindra", "sec": "IT"},
    {"s": "GRASIM", "n": "Grasim", "sec": "Cement"},
    {"s": "TRENT", "n": "Trent", "sec": "Consumer"},
    {"s": "SBILIFE", "n": "SBI Life", "sec": "Financial Services"},
    {"s": "BAJAJ-AUTO", "n": "Bajaj Auto", "sec": "Auto"},
    {"s": "CIPLA", "n": "Cipla", "sec": "Pharma"},
    {"s": "DRREDDY", "n": "Dr Reddy's", "sec": "Pharma"},
    {"s": "HDFCLIFE", "n": "HDFC Life", "sec": "Financial Services"},
    {"s": "EICHERMOT", "n": "Eicher Motors", "sec": "Auto"},
    {"s": "TATACONSUM", "n": "Tata Consumer", "sec": "FMCG"},
    {"s": "APOLLOHOSP", "n": "Apollo Hospitals", "sec": "Pharma"},
    {"s": "SHRIRAMFIN", "n": "Shriram Finance", "sec": "Financial Services"},
    {"s": "HEROMOTOCO", "n": "Hero MotoCorp", "sec": "Auto"},
    {"s": "INDUSINDBK", "n": "IndusInd Bank", "sec": "Banking"},
    {"s": "BEL", "n": "Bharat Electronics", "sec": "Defence"},
    {"s": "JIOFIN", "n": "Jio Financial", "sec": "Financial Services"},
    {"s": "TMPV", "n": "Tata Motors PV", "sec": "Auto"},
    {"s": "INDIGO", "n": "InterGlobe Aviation", "sec": "Aviation"},
]

_DISPLAY_BY_YF: Dict[str, Dict[str, str]] = {t["yf"]: t for t in TICKER_STRIP}


def clean(symbol: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", symbol.upper())


def to_yahoo(symbol: str) -> str:
    """Map a UI symbol (e.g. 'NIFTY 50', 'TATASTEEL', 'AAPL', 'BZ=F') to a Yahoo symbol."""
    raw = symbol.strip().upper()
    if not raw:
        return raw
    # Already a Yahoo-style symbol
    key = clean(raw)
    if key in ALIASES:
        return ALIASES[key]
    # US listings from the All Stocks list carry a ".US" tag (Yahoo uses the bare ticker, with "-" for share classes)
    if raw.endswith(".US"):
        return raw[:-3].replace("/", "-").replace(".", "-")
    if raw.startswith("^") or "=" in raw or re.search(r"\.[A-Z]{1,3}$", raw):
        return raw
    if key in US_TICKERS:
        return key
    # Indian equity by default (keep '&' and '-' used by NSE symbols such as M&M, BAJAJ-AUTO)
    nse = re.sub(r"[^A-Z0-9&\-]", "", raw)
    return f"{nse}.NS"


def display_label(yf_symbol: str) -> Optional[str]:
    item = _DISPLAY_BY_YF.get(yf_symbol)
    return item["label"] if item else None
