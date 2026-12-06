"""Small in-process TTL cache.

Upstream market and news sources rate-limit aggressively, so every outbound
call goes through this cache. If a refresh fails, the last good value is used
only while it is younger than `max_stale` seconds and is flagged as delayed;
after that the request fails and the UI shows the data as unavailable.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Awaitable, Callable, Dict, Tuple

_store: Dict[str, Tuple[float, Any]] = {}
_locks: Dict[str, asyncio.Lock] = {}


def _lock(key: str) -> asyncio.Lock:
    lock = _locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _locks[key] = lock
    return lock


def peek(key: str) -> Tuple[float, Any] | None:
    return _store.get(key)


def put(key: str, value: Any) -> None:
    _store[key] = (time.time(), value)


async def cached(key: str, ttl: float, loader: Callable[[], Awaitable[Any]],
                 max_stale: float = 900) -> Tuple[Any, bool]:
    """Return (value, is_stale). Raises when no fresh enough value exists."""
    hit = _store.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1], False

    async with _lock(key):
        hit = _store.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1], False
        try:
            value = await loader()
        except Exception:
            if hit and time.time() - hit[0] < max(ttl, max_stale):
                return hit[1], True
            raise
        put(key, value)
        return value, False
