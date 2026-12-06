"""
Paper trading review.

The paper account (virtual cash, positions and the order log) lives in the
user's saved state. This module replays the order log, values open positions
at live prices and turns the result into a performance and behaviour report:
returns against the NIFTY 50, win rate, payoff, risk concentration and trading
habits such as averaging down, chasing big up-days or holding losers longer
than winners.
"""
from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import market
import universe

DAY = 86400.0


def _f(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _pct(a: float, b: float) -> Optional[float]:
    return round(a / b * 100, 2) if b else None


def _replay(trades: List[Dict[str, Any]]) -> Dict[str, Any]:
    """FIFO replay of the order log: closed lots, holding periods and order habits."""
    lots: Dict[str, List[List[float]]] = {}
    avg: Dict[str, List[float]] = {}  # symbol -> [qty, avg cost]
    closed: List[Dict[str, Any]] = []
    habits = {"averaged_down": 0, "chased_up_days": 0, "bought_after_drop": 0, "buys": 0, "sells": 0}
    for t in sorted(trades, key=lambda x: _f(x.get("t"))):
        sym, qty, price, ts = str(t.get("sym")), _f(t.get("qty")), _f(t.get("price")), _f(t.get("t")) / 1000
        if qty <= 0 or price <= 0:
            continue
        day = _f(t.get("day_change_pct"), 0.0)
        if t.get("side") == "BUY":
            habits["buys"] += 1
            q, a = avg.get(sym, [0.0, 0.0])
            if q > 0 and price < a * 0.97:
                habits["averaged_down"] += 1
            if day >= 3:
                habits["chased_up_days"] += 1
            if day <= -3:
                habits["bought_after_drop"] += 1
            avg[sym] = [q + qty, (q * a + qty * price) / (q + qty)]
            lots.setdefault(sym, []).append([qty, price, ts])
        else:
            habits["sells"] += 1
            q, a = avg.get(sym, [0.0, 0.0])
            left, cost, held = qty, 0.0, 0.0
            for lot in lots.get(sym, []):
                if left <= 0:
                    break
                take = min(lot[0], left)
                cost += take * lot[1]
                held += take * max(0.0, ts - lot[2]) / DAY
                lot[0] -= take
                left -= take
            lots[sym] = [lot for lot in lots.get(sym, []) if lot[0] > 1e-9]
            matched = qty - left
            if matched <= 0:
                continue
            pnl = _f(t.get("realized"), matched * price - cost)
            closed.append({"sym": sym, "qty": matched, "pnl": round(pnl, 2), "return_pct": _pct(matched * price - cost, cost),
                           "days_held": round(held / matched, 1), "at": ts})
            avg[sym] = [max(0.0, q - matched), a]
    open_lots = {s: ls for s, ls in lots.items() if ls}
    return {"closed": closed, "habits": habits, "open_lots": open_lots}


async def _industries(symbols: List[str]) -> Dict[str, str]:
    try:
        # Industry tags are a nice-to-have: never let a cold stock-list download stall the review.
        data = await asyncio.wait_for(universe._market("india"), timeout=6)
    except Exception:
        return {}
    want = set(symbols)
    return {r["symbol"]: r["industry"] for r in data["rows"] if r["symbol"] in want and r.get("industry")}


async def _benchmark(since: float) -> Optional[Dict[str, Any]]:
    try:
        candles, nowq = await asyncio.wait_for(asyncio.gather(market.daily_closes("^NSEI"), market.quotes(["NIFTY"])), timeout=8)
        now = nowq["quotes"].get("NIFTY") or {}
    except Exception:
        return None
    base = None
    for c in candles:
        if c["t"] <= since:
            base = c["c"]
    if base is None and candles:
        base = candles[0]["c"]
    if not base or not now.get("price"):
        return None
    return {"name": "NIFTY 50", "from": round(base, 2), "now": now["price"], "return_pct": _pct(now["price"] - base, base)}


async def review(state: Dict[str, Any]) -> Dict[str, Any]:
    start_cash = _f(state.get("start_cash"), 1_000_000)
    cash = _f(state.get("cash"), start_cash)
    trades = [t for t in (state.get("trades") or []) if isinstance(t, dict)][-2000:]
    positions = {s: p for s, p in (state.get("positions") or {}).items() if _f((p or {}).get("qty")) > 0}
    started = _f(state.get("started_at"), time.time() * 1000) / 1000

    live_task = market.quotes(list(positions)) if positions else asyncio.sleep(0, {"quotes": {}})
    live_res, inds = await asyncio.gather(live_task, _industries(list(positions)))
    live = live_res.get("quotes", {})
    rows, invested, value = [], 0.0, 0.0
    for sym, p in positions.items():
        qty, avg = _f(p.get("qty")), _f(p.get("avg"))
        q = live.get(sym) or {}
        price = _f(q.get("price"), avg)
        cost, val = qty * avg, qty * price
        invested += cost
        value += val
        rows.append({"symbol": sym, "name": p.get("name") or sym, "qty": qty, "avg": round(avg, 2), "price": price,
                     "value": round(val, 2), "pnl": round(val - cost, 2), "pnl_pct": _pct(val - cost, cost),
                     "industry": inds.get(sym), "market_state": q.get("market_state")})
    equity = cash + value
    rp = _replay(trades)
    closed, habits = rp["closed"], rp["habits"]
    realized = round(sum(c["pnl"] for c in closed), 2)
    charges = round(sum(_f(t.get("charges")) for t in trades), 2)
    wins = [c for c in closed if c["pnl"] > 0]
    losses = [c for c in closed if c["pnl"] <= 0]
    gross_win, gross_loss = sum(c["pnl"] for c in wins), -sum(c["pnl"] for c in losses)
    avg_win = round(gross_win / len(wins), 2) if wins else None
    avg_loss = round(-gross_loss / len(losses), 2) if losses else None

    def mean_days(cs):
        return round(sum(c["days_held"] for c in cs) / len(cs), 1) if cs else None

    now = time.time()
    first_trade = min((_f(t.get("t")) / 1000 for t in trades), default=started)
    weeks = max(1.0, (now - min(started, first_trade)) / (7 * DAY))
    bench = await _benchmark(min(started, first_trade))
    total_return = _pct(equity - start_cash, start_cash)

    by_ind: Dict[str, float] = {}
    for r in rows:
        by_ind[r["industry"] or "Other"] = by_ind.get(r["industry"] or "Other", 0) + r["value"]
    largest = max(rows, key=lambda r: r["value"], default=None)
    largest_pct = _pct(largest["value"], equity) if largest else 0
    top_ind = max(by_ind.items(), key=lambda kv: kv[1], default=(None, 0))
    top_ind_pct = _pct(top_ind[1], equity) if top_ind[0] else 0
    cash_pct = _pct(cash, equity)
    losers_open = [r for r in rows if (r["pnl_pct"] or 0) <= -10]

    metrics = {
        "start_cash": start_cash, "cash": round(cash, 2), "invested_at_cost": round(invested, 2), "holdings_value": round(value, 2),
        "equity": round(equity, 2), "total_return_pct": total_return, "realized_pnl": realized,
        "unrealized_pnl": round(value - invested, 2), "charges_paid": charges, "orders": len(trades),
        "orders_per_week": round(len(trades) / weeks, 1), "closed_trades": len(closed), "win_rate_pct": _pct(len(wins), len(closed)),
        "avg_win": avg_win, "avg_loss": avg_loss,
        "payoff_ratio": round(avg_win / -avg_loss, 2) if avg_win and avg_loss else None,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss else None,
        "avg_days_held_winners": mean_days(wins), "avg_days_held_losers": mean_days(losses),
        "open_positions": len(rows), "largest_position_pct": largest_pct, "largest_position": largest["symbol"] if largest else None,
        "top_industry": top_ind[0], "top_industry_pct": top_ind_pct, "cash_pct": cash_pct,
        "days_active": round((now - min(started, first_trade)) / DAY, 1),
    }

    good: List[str] = []
    improve: List[str] = []
    score = 50.0
    if bench and total_return is not None and bench["return_pct"] is not None and metrics["days_active"] >= 1:
        diff = total_return - bench["return_pct"]
        metrics["vs_nifty_pct_points"] = round(diff, 2)
        score += max(-15, min(15, diff * 1.5))
        (good if diff >= 0 else improve).append(
            f"Your account returned {total_return:+.2f}% against {bench['return_pct']:+.2f}% for the NIFTY 50 over the same period"
            + (", so you are ahead of simply holding the index." if diff >= 0 else ", so an index fund would have done better so far."))
    if metrics["days_active"] < 1 and trades:
        improve.append("Your account is less than a day old, so the comparison with the NIFTY 50 starts tomorrow.")
    if len(closed) >= 3:
        wr = metrics["win_rate_pct"] or 0
        pf = metrics["profit_factor"]
        score += (wr - 50) / 5
        if wr >= 55:
            good.append(f"You won {wr}% of your {len(closed)} closed trades.")
        if pf is not None:
            score += max(-10, min(10, (pf - 1) * 8))
        if metrics["payoff_ratio"] and metrics["payoff_ratio"] >= 1.5:
            good.append(f"Your average win (₹{avg_win:,.0f}) is {metrics['payoff_ratio']}x your average loss, which lets you be profitable even with fewer winners.")
        elif metrics["payoff_ratio"] and metrics["payoff_ratio"] < 1:
            improve.append(f"Your average loss (₹{-avg_loss:,.0f}) is bigger than your average win (₹{avg_win:,.0f}). Decide an exit level before you buy and keep losses smaller than your target gains.")
        dw, dl = metrics["avg_days_held_winners"], metrics["avg_days_held_losers"]
        if dw is not None and dl is not None and dl > dw * 1.5 and dl - dw >= 2:
            score -= 6
            improve.append(f"You hold losing trades for {dl} days on average but sell winners after {dw} days. This is the disposition effect: cutting winners early and letting losers run.")
        elif dw is not None and dl is not None and dw >= dl:
            good.append("You let winning trades run at least as long as losing ones, which is a healthy habit.")
    else:
        improve.append("Close a few more trades to unlock win rate, payoff ratio and holding-period analysis (at least 3 sells).")
    if habits["averaged_down"]:
        score -= min(8, habits["averaged_down"] * 2)
        improve.append(f"You averaged down {habits['averaged_down']} time(s), buying more below your average cost. Only do this when your reason for owning the stock still holds.")
    if habits["chased_up_days"]:
        score -= min(6, habits["chased_up_days"] * 1.5)
        improve.append(f"{habits['chased_up_days']} buy order(s) came on days the stock was already up 3% or more. Chasing moves often means buying near short-term tops.")
    if habits["bought_after_drop"] and not habits["chased_up_days"]:
        good.append("You tend to buy on down days rather than chasing rallies.")
    if metrics["orders_per_week"] > 15:
        score -= 6
        improve.append(f"About {metrics['orders_per_week']} orders a week is a lot: charges of ₹{charges:,.0f} so far eat into returns. Fewer, higher-conviction trades usually work better.")
    if largest_pct and largest_pct > 25:
        score -= 6
        improve.append(f"{largest['symbol']} is {largest_pct}% of your account. Keeping any single stock under about 10-15% limits the damage from one bad result.")
    elif rows and largest_pct is not None and largest_pct <= 15:
        good.append(f"Position sizes are controlled: no single stock is above {largest_pct}% of the account.")
    if top_ind[0] and top_ind_pct and top_ind_pct > 40:
        score -= 4
        improve.append(f"{top_ind_pct}% of your account is in {top_ind[0]}. One sector shock would hit most of your portfolio.")
    if cash_pct is not None and cash_pct > 80 and trades:
        improve.append(f"{cash_pct}% of your account is still cash. That is fine while learning, but returns will track cash rather than the market.")
    if losers_open:
        improve.append("Open positions down 10% or more: " + ", ".join(f"{r['symbol']} ({r['pnl_pct']}%)" for r in losers_open[:4])
                       + ". Re-check whether your original reason for buying still holds.")
    if not trades:
        improve = ["Place your first paper trade to start building a track record."]
        good = []
        score = 50.0
    score = int(max(0, min(100, round(score))))
    grade = "Excellent" if score >= 80 else "Good" if score >= 65 else "Developing" if score >= 45 else "Needs work"

    return {
        "as_of": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "score": score, "grade": grade, "metrics": metrics, "benchmark": bench, "habits": habits,
        "positions": sorted(rows, key=lambda r: -r["value"]), "industry_mix": {k: _pct(v, equity) for k, v in by_ind.items()},
        "recent_closed": sorted(closed, key=lambda c: -c["at"])[:10],
        "strengths": good, "improvements": improve,
        "method": "Positions valued at live prices; closed trades matched FIFO; benchmark is the NIFTY 50 from your first trade. Scores are a learning aid, not a rating.",
    }
