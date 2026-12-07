"""Technical indicators, news analysis and calculators."""
import math

import chat
import news
import screens


def _candles(closes, volume=1000):
    return [{"t": 1_700_000_000 + i * 86400, "o": c, "h": c * 1.01, "l": c * 0.99, "c": c, "v": volume} for i, c in enumerate(closes)]


def test_rsi_extremes():
    assert screens._rsi([float(i) for i in range(1, 40)]) == 100.0
    assert screens._rsi([float(i) for i in range(40, 1, -1)]) == 0.0


def test_breakout_and_volume_shock_are_flagged():
    closes = [100.0 + math.sin(i / 3) for i in range(260)] + [120.0]
    candles = _candles(closes)
    candles[-1]["v"] = 5000
    a = screens.analyse(candles)
    assert "breakout_20d" in a["screens"] and "high_52w" in a["screens"]
    assert "volume_shockers" in a["screens"] and a["vol_ratio"] == 5.0


def test_too_few_candles_are_skipped():
    assert screens.analyse(_candles([100.0] * 30)) is None


def test_sentiment_direction():
    assert news.sentiment("Sensex surges to record high as profits jump")["score"] > 0
    assert news.sentiment("Markets crash as losses deepen and stocks plunge")["score"] < 0


def test_dedupe_drops_repeated_links_and_near_identical_titles():
    items = [
        {"link": "https://a.example/x?utm=1", "title": "RBI cuts repo rate by 25 basis points", "published": 3},
        {"link": "https://a.example/x", "title": "Anything", "published": 2},
        {"link": "https://b.example/y", "title": "RBI cuts repo rate by 25 basis points today", "published": 1},
        {"link": "https://c.example/z", "title": "Crude oil climbs on supply worries", "published": 0},
    ]
    kept = news.dedupe(items)
    assert [k["link"] for k in kept] == ["https://a.example/x?utm=1", "https://c.example/z"]


def test_sip_and_emi_formulas():
    sip = chat.calculate("sip", 10000, 10, 12)
    assert sip["invested"] == 1_200_000 and 2_300_000 < sip["future_value"] < 2_330_000
    emi = chat.calculate("emi", 1_000_000, 20, 9)
    assert 8990 <= emi["emi"] <= 9000
