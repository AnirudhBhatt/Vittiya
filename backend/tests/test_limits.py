"""Handling of provider rate limits: the IPO feed quota and the model token budget."""
import time

import chat
import ipo


class Resp:
    def __init__(self, status=429, body=None, headers=None, text=""):
        self.status_code, self._body, self.headers, self.text = status, body or {}, headers or {}, text

    def json(self):
        return self._body


def test_daily_ipo_quota_waits_until_midnight_ist():
    why, until = ipo._refusal(Resp(body={"error": "daily_quota_reached", "resets_at": "08 Dec 2026, 12:00 AM IST"}))
    assert "daily limit" in why and "08 Dec 2026" in why
    assert until == ipo._next_midnight_ist()


def test_per_minute_ipo_limit_honours_retry_after_within_bounds():
    _, until = ipo._refusal(Resp(headers={"Retry-After": "30"}))
    assert 25 <= until - time.time() <= 31
    _, until = ipo._refusal(Resp(headers={"Retry-After": "99999"}))
    assert until - time.time() <= 300


def test_token_budget_from_headers_and_wait():
    model = "test/model"
    chat._BUDGET.pop(model, None)
    chat._note_budget(model, Resp(status=200, headers={
        "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "2000", "x-ratelimit-reset-tokens": "45s"}))
    assert chat._wait_for(model, 1500) == 0.0
    wait = chat._wait_for(model, 5000)
    assert 0 < wait < 45
    assert chat._wait_for(model, 9000) == float("inf")


def test_daily_429_does_not_change_the_minute_budget():
    model = "test/daily"
    chat._BUDGET.pop(model, None)
    chat._note_budget(model, Resp(text="Rate limit reached on tokens per day (TPD): Limit 200000, Used 199406, Requested 3363"))
    assert model not in chat._BUDGET
