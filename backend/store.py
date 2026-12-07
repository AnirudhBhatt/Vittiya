"""User state and activity history (watchlist, holdings, tracked IPOs, SIP plans,
scenarios run, stress tests and questions asked). Quotes, charts and headlines are
never stored: they are fetched live. The one exception is the latest snapshot of a
quota-limited feed (the IPO feed), shared by every visitor so the free plan's daily
quota is enough; it is always shown with the time it was fetched.

Each browser gets a random sync code; its state is stored as one JSON document.
Uses Postgres when DATABASE_URL (or POSTGRES_URL) is set, e.g. a free Neon
database, and a local SQLite file otherwise so development needs no setup.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, Optional

MAX_BYTES = 384 * 1024
CODE_RE = re.compile(r"^[a-z0-9]{4}(-[a-z0-9]{4}){3}$")
ALLOWED_KEYS = {"watchlist", "holdings", "applied_ipos", "sip_plans", "paper"}

_DSN = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL") or ""
_SQLITE = Path(os.getenv("STATE_DB_PATH") or (
    "/tmp/vittiya_state.db" if os.getenv("VERCEL") else Path(__file__).parent / ".data" / "state.db"))
_ready = False
_lock = asyncio.Lock()


def backend_name() -> str:
    return "postgres" if _DSN else "sqlite"


def valid_code(code: str) -> bool:
    return bool(CODE_RE.match(code))


def clean(data: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: v for k, v in data.items() if k in ALLOWED_KEYS}
    if len(json.dumps(out)) > MAX_BYTES:
        raise ValueError("State is too large")
    return out


# ------------------------------------------------------------------ postgres
async def _pg():
    import asyncpg  # imported lazily so local development works without it

    return await asyncpg.connect(_DSN, timeout=10, statement_cache_size=0)


async def _pg_init(conn) -> None:
    await conn.execute(
        """CREATE TABLE IF NOT EXISTS user_state (
               code TEXT PRIMARY KEY,
               data JSONB NOT NULL,
               updated_at DOUBLE PRECISION NOT NULL
           );
           CREATE TABLE IF NOT EXISTS user_history (
               id BIGSERIAL PRIMARY KEY,
               code TEXT NOT NULL,
               kind TEXT NOT NULL,
               title TEXT NOT NULL,
               detail JSONB,
               at DOUBLE PRECISION NOT NULL
           );
           CREATE INDEX IF NOT EXISTS user_history_code_at ON user_history (code, at DESC);
           CREATE TABLE IF NOT EXISTS feed_snapshot (
               name TEXT PRIMARY KEY,
               data JSONB NOT NULL,
               saved_at DOUBLE PRECISION NOT NULL
           );"""
    )


async def _pg_conn():
    global _ready
    conn = await _pg()
    if not _ready:
        await _pg_init(conn)
        _ready = True
    return conn


# -------------------------------------------------------------------- sqlite
def _sqlite_conn() -> sqlite3.Connection:
    _SQLITE.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(_SQLITE)
    conn.execute("CREATE TABLE IF NOT EXISTS user_state (code TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at REAL NOT NULL)")
    conn.execute("CREATE TABLE IF NOT EXISTS user_history (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, "
                 "kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, at REAL NOT NULL)")
    conn.execute("CREATE TABLE IF NOT EXISTS feed_snapshot (name TEXT PRIMARY KEY, data TEXT NOT NULL, saved_at REAL NOT NULL)")
    return conn


# ----------------------------------------------------------------------- api
async def get(code: str) -> Optional[Dict[str, Any]]:
    if _DSN:
        conn = await _pg_conn()
        try:
            row = await conn.fetchrow("SELECT data, updated_at FROM user_state WHERE code = $1", code)
        finally:
            await conn.close()
        if not row:
            return None
        data = row["data"]
        return {"data": json.loads(data) if isinstance(data, str) else data, "updated_at": row["updated_at"]}

    async with _lock:
        with _sqlite_conn() as conn:
            row = conn.execute("SELECT data, updated_at FROM user_state WHERE code = ?", (code,)).fetchone()
    return {"data": json.loads(row[0]), "updated_at": row[1]} if row else None


async def put(code: str, data: Dict[str, Any]) -> float:
    now = time.time()
    payload = json.dumps(clean(data))
    if _DSN:
        conn = await _pg_conn()
        try:
            await conn.execute(
                """INSERT INTO user_state (code, data, updated_at) VALUES ($1, $2::jsonb, $3)
                   ON CONFLICT (code) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at""",
                code, payload, now,
            )
        finally:
            await conn.close()
        return now

    async with _lock:
        with _sqlite_conn() as conn:
            conn.execute(
                "INSERT INTO user_state (code, data, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(code) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                (code, payload, now),
            )
    return now


# ------------------------------------------------------------------- history
HISTORY_KINDS = {"simulation", "stress_test", "question", "ipo_tracked", "watchlist", "sip_plan", "holding", "paper_trade"}
HISTORY_KEEP = 200


async def add_history(code: str, kind: str, title: str, detail: Optional[Dict[str, Any]]) -> float:
    if kind not in HISTORY_KINDS:
        raise ValueError("Unknown history kind")
    now = time.time()
    title = title.strip()[:240]
    payload = json.dumps(detail or {})
    if len(payload) > 8 * 1024:
        raise ValueError("History detail is too large")
    if _DSN:
        conn = await _pg_conn()
        try:
            await conn.execute("INSERT INTO user_history (code, kind, title, detail, at) VALUES ($1, $2, $3, $4::jsonb, $5)",
                               code, kind, title, payload, now)
            await conn.execute(
                "DELETE FROM user_history WHERE code = $1 AND id NOT IN "
                "(SELECT id FROM user_history WHERE code = $1 ORDER BY at DESC LIMIT $2)", code, HISTORY_KEEP)
        finally:
            await conn.close()
        return now
    async with _lock:
        with _sqlite_conn() as conn:
            conn.execute("INSERT INTO user_history (code, kind, title, detail, at) VALUES (?, ?, ?, ?, ?)",
                         (code, kind, title, payload, now))
            conn.execute("DELETE FROM user_history WHERE code = ? AND id NOT IN "
                         "(SELECT id FROM user_history WHERE code = ? ORDER BY at DESC LIMIT ?)", (code, code, HISTORY_KEEP))
    return now


async def list_history(code: str, limit: int = 100) -> list:
    if _DSN:
        conn = await _pg_conn()
        try:
            rows = await conn.fetch("SELECT kind, title, detail, at FROM user_history WHERE code = $1 ORDER BY at DESC LIMIT $2",
                                    code, limit)
        finally:
            await conn.close()
        return [{"kind": r["kind"], "title": r["title"],
                 "detail": json.loads(r["detail"]) if isinstance(r["detail"], str) else r["detail"], "at": r["at"]}
                for r in rows]
    async with _lock:
        with _sqlite_conn() as conn:
            rows = conn.execute("SELECT kind, title, detail, at FROM user_history WHERE code = ? ORDER BY at DESC LIMIT ?",
                                (code, limit)).fetchall()
    return [{"kind": k, "title": t, "detail": json.loads(d or "{}"), "at": a} for k, t, d, a in rows]


async def clear_history(code: str) -> None:
    if _DSN:
        conn = await _pg_conn()
        try:
            await conn.execute("DELETE FROM user_history WHERE code = $1", code)
        finally:
            await conn.close()
        return
    async with _lock:
        with _sqlite_conn() as conn:
            conn.execute("DELETE FROM user_history WHERE code = ?", (code,))


# ------------------------------------------------------------- feed snapshots
async def get_snapshot(name: str) -> Optional[Dict[str, Any]]:
    """The latest saved copy of a quota-limited feed: {"data": ..., "saved_at": epoch seconds}, or None."""
    if _DSN:
        conn = await _pg_conn()
        try:
            row = await conn.fetchrow("SELECT data, saved_at FROM feed_snapshot WHERE name = $1", name)
        finally:
            await conn.close()
        if not row:
            return None
        data = row["data"]
        return {"data": json.loads(data) if isinstance(data, str) else data, "saved_at": row["saved_at"]}
    async with _lock:
        with _sqlite_conn() as conn:
            row = conn.execute("SELECT data, saved_at FROM feed_snapshot WHERE name = ?", (name,)).fetchone()
    return {"data": json.loads(row[0]), "saved_at": row[1]} if row else None


async def put_snapshot(name: str, data: Dict[str, Any]) -> float:
    now = time.time()
    payload = json.dumps(data)
    if _DSN:
        conn = await _pg_conn()
        try:
            await conn.execute(
                """INSERT INTO feed_snapshot (name, data, saved_at) VALUES ($1, $2::jsonb, $3)
                   ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, saved_at = EXCLUDED.saved_at""",
                name, payload, now)
        finally:
            await conn.close()
        return now
    async with _lock:
        with _sqlite_conn() as conn:
            conn.execute("INSERT INTO feed_snapshot (name, data, saved_at) VALUES (?, ?, ?) "
                         "ON CONFLICT(name) DO UPDATE SET data = excluded.data, saved_at = excluded.saved_at", (name, payload, now))
    return now
