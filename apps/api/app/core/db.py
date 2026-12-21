"""
Dual-dialect database layer for VyaparVoice v2.0.

Supports:
- Supabase PostgreSQL via psycopg 3 + psycopg_pool.ConnectionPool (Supavisor Transaction
  Pooler port 6543 safe: prepare_threshold=None, autocommit=False, min_size=1, max_size=5,
  dict_row factory — Render 512 MB safe).
- Local SQLite WAL fallback when DATABASE_URL is unset or not a Postgres URL.

Provides:
- normalize_database_url(url)
- build_pool_config(url)
- translate_placeholders(sql)  ('?' -> '%s' outside quotes/comments)
- get_db_conn()                (sync atomic transaction context manager)
- get_async_db_conn()          (async atomic transaction context manager)
- init_db() / init_db_sync() / close_db()
"""

from __future__ import annotations

import asyncio
import logging
import os
import sqlite3
import threading
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, Generator, Iterable, Optional, Sequence, Tuple

from apps.api.app.core.config import settings
from apps.api.app.core.migrations import apply_migrations, apply_migrations_sync

logger = logging.getLogger("vyaparvoice_api.db")

DEFAULT_SHOP_ID = "demo-shop"
DEFAULT_CONNECT_TIMEOUT = 30.0
POOL_MIN_SIZE = 1
POOL_MAX_SIZE = 5

_pool_lock = threading.Lock()
_pg_pool: Any = None
_pg_pool_url: Optional[str] = None


def normalize_database_url(url: str) -> str:
    """Normalize postgres:// URLs (Render/Supabase/Heroku legacy format) to postgresql://."""
    cleaned = (url or "").strip()
    if cleaned.lower().startswith("postgres://"):
        return "postgresql://" + cleaned[len("postgres://") :]
    return cleaned


def is_postgres_url(url: str) -> bool:
    """Return True if the supplied URL targets PostgreSQL."""
    cleaned = (url or "").strip().lower()
    return cleaned.startswith(("postgres://", "postgresql://"))


def is_postgres() -> bool:
    """Return True when the active backend configured in settings is PostgreSQL."""
    return is_postgres_url(settings.DATABASE_URL)


def get_db_backend() -> str:
    """Return active DB backend identifier: 'postgres' or 'sqlite'."""
    return "postgres" if is_postgres() else "sqlite"


def _get_dict_row_factory() -> Any:
    """Lazily import psycopg.rows.dict_row so local SQLite environments don't require psycopg."""
    try:
        from psycopg.rows import dict_row

        return dict_row
    except ImportError:
        return None


def build_pool_config(url: str) -> Dict[str, Any]:
    """
    Build pool configuration safe for Supavisor Transaction Pooler (port 6543)
    and Render 512 MB free tier.

    - prepare_threshold=None disables server-side prepared statements (required by Supavisor)
    - autocommit=False enforces explicit atomic transactions
    - min_size=1, max_size=5 caps memory/connections for Render 512 MB safety
    - row_factory=dict_row returns dict-like rows keyed by column name
    """
    conninfo = normalize_database_url(url)
    row_factory = _get_dict_row_factory()
    conn_kwargs: Dict[str, Any] = {
        "autocommit": False,
        "prepare_threshold": None,
        "row_factory": row_factory,
    }
    return {
        "conninfo": conninfo,
        "min_size": POOL_MIN_SIZE,
        "max_size": POOL_MAX_SIZE,
        "autocommit": False,
        "prepare_threshold": None,
        "row_factory": row_factory,
        "kwargs": conn_kwargs,
    }


def translate_placeholders(sql: str) -> str:
    """
    Translate SQLite '?' positional placeholders to psycopg '%s' placeholders,
    leaving '?' untouched inside single-quoted strings, double-quoted identifiers,
    dollar-quoted blocks, line comments (--), and block comments (/* ... */).
    """
    if "?" not in sql:
        return sql

    out: list[str] = []
    i = 0
    n = len(sql)

    while i < n:
        ch = sql[i]

        # Line comment: -- ... \n
        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            end = sql.find("\n", i + 2)
            if end == -1:
                out.append(sql[i:])
                break
            out.append(sql[i : end + 1])
            i = end + 1
            continue

        # Block comment: /* ... */
        if ch == "/" and i + 1 < n and sql[i + 1] == "*":
            end = sql.find("*/", i + 2)
            if end == -1:
                out.append(sql[i:])
                break
            out.append(sql[i : end + 2])
            i = end + 2
            continue

        # Single-quoted string literal (handles '' and backslash escapes)
        if ch == "'":
            is_escape_str = i > 0 and sql[i - 1] in ("E", "e") and (
                i == 1 or not (sql[i - 2].isalnum() or sql[i - 2] == "_")
            )
            out.append(ch)
            i += 1
            while i < n:
                c = sql[i]
                out.append(c)
                if is_escape_str and c == "\\" and i + 1 < n:
                    i += 1
                    out.append(sql[i])
                    i += 1
                    continue
                if c == "'":
                    if i + 1 < n and sql[i + 1] == "'":
                        out.append("'")
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            continue

        # Double-quoted identifier (handles "")
        if ch == '"':
            out.append(ch)
            i += 1
            while i < n:
                c = sql[i]
                out.append(c)
                if c == '"':
                    if i + 1 < n and sql[i + 1] == '"':
                        out.append('"')
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            continue

        # Dollar-quoted string ($tag$...$tag$)
        if ch == "$":
            j = i + 1
            while j < n and (sql[j].isalnum() or sql[j] == "_"):
                j += 1
            if j < n and sql[j] == "$":
                tag = sql[i : j + 1]
                end = sql.find(tag, j + 1)
                if end != -1:
                    out.append(sql[i : end + len(tag)])
                    i = end + len(tag)
                    continue

        if ch == "?":
            out.append("%s")
            i += 1
            continue

        out.append(ch)
        i += 1

    return "".join(out)


def _create_pg_pool(url: str) -> Any:
    """Lazily import psycopg_pool and construct a bounded ConnectionPool."""
    from psycopg_pool import ConnectionPool

    cfg = build_pool_config(url)
    pool = ConnectionPool(
        conninfo=cfg["conninfo"],
        min_size=cfg["min_size"],
        max_size=cfg["max_size"],
        kwargs=cfg["kwargs"],
        open=True,
    )
    return pool


def get_pool() -> Any:
    """Return (and lazily initialize) the shared psycopg ConnectionPool."""
    global _pg_pool, _pg_pool_url
    url = normalize_database_url(settings.DATABASE_URL)
    if not is_postgres_url(url):
        raise RuntimeError("DATABASE_URL is not configured for PostgreSQL.")

    with _pool_lock:
        if _pg_pool is not None and _pg_pool_url == url:
            return _pg_pool
        if _pg_pool is not None:
            try:
                _pg_pool.close()
            except Exception as exc:  # pragma: no cover
                logger.warning("Error closing previous Postgres pool: %s", exc)
        _pg_pool = _create_pg_pool(url)
        _pg_pool_url = url
        return _pg_pool


def close_pool() -> None:
    """Close the shared Postgres ConnectionPool if initialized."""
    global _pg_pool, _pg_pool_url
    with _pool_lock:
        if _pg_pool is not None:
            try:
                _pg_pool.close()
            finally:
                _pg_pool = None
                _pg_pool_url = None


class SyncDBConnection:
    """
    Thin synchronous connection wrapper unifying sqlite3 and psycopg 3 connections.
    Translates '?' -> '%s' automatically when dialect == 'postgres'.
    """

    def __init__(self, raw_conn: Any, dialect: str):
        self._conn = raw_conn
        self.dialect = dialect
        self.is_postgres = dialect == "postgres"

    @property
    def raw(self) -> Any:
        return self._conn

    @property
    def in_transaction(self) -> bool:
        if not self.is_postgres:
            return bool(self._conn.in_transaction)
        try:
            from psycopg.pq import TransactionStatus

            return self._conn.info.transaction_status != TransactionStatus.IDLE
        except Exception:
            return True

    def execute(self, sql: str, params: Optional[Sequence[Any]] = None) -> Any:
        if self.is_postgres:
            pg_sql = translate_placeholders(sql)
            cur = self._conn.cursor()
            if params is None:
                cur.execute(pg_sql)
            else:
                cur.execute(pg_sql, params)
            return cur
        if params is None:
            return self._conn.execute(sql)
        return self._conn.execute(sql, params)

    def executemany(self, sql: str, seq_of_params: Iterable[Sequence[Any]]) -> Any:
        if self.is_postgres:
            pg_sql = translate_placeholders(sql)
            cur = self._conn.cursor()
            cur.executemany(pg_sql, seq_of_params)
            return cur
        return self._conn.executemany(sql, seq_of_params)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


class _AsyncPgExecuteResult:
    """
    Awaitable AND async-context-manager cursor wrapper mimicking aiosqlite's
    `cur = await db.execute(...)` and `async with db.execute(...) as cur:` idioms.
    """

    def __init__(self, conn: Any, sql: str, params: Optional[Sequence[Any]] = None):
        self._conn = conn
        self._sql = translate_placeholders(sql)
        self._params = params
        self._cursor: Any = None

    def _run_sync(self) -> "AsyncPgCursor":
        cur = self._conn.cursor()
        if self._params is None:
            cur.execute(self._sql)
        else:
            cur.execute(self._sql, self._params)
        self._cursor = AsyncPgCursor(cur)
        return self._cursor

    def __await__(self):
        return asyncio.to_thread(self._run_sync).__await__()

    async def __aenter__(self) -> "AsyncPgCursor":
        return await asyncio.to_thread(self._run_sync)

    async def __aexit__(self, exc_type, exc, tb) -> None:
        if self._cursor is not None:
            await self._cursor.close()


class AsyncPgCursor:
    """Async cursor adapter over a psycopg 3 synchronous cursor."""

    def __init__(self, raw_cursor: Any):
        self._cur = raw_cursor

    @property
    def rowcount(self) -> int:
        return int(self._cur.rowcount)

    @property
    def description(self) -> Any:
        return self._cur.description

    @property
    def lastrowid(self) -> Any:
        # PostgreSQL does not expose SQLite lastrowid; use RETURNING in SQL instead.
        return None

    async def fetchone(self) -> Any:
        return await asyncio.to_thread(self._cur.fetchone)

    async def fetchall(self) -> list[Any]:
        return await asyncio.to_thread(self._cur.fetchall)

    async def fetchmany(self, size: int = 1) -> list[Any]:
        return await asyncio.to_thread(self._cur.fetchmany, size)

    async def close(self) -> None:
        try:
            await asyncio.to_thread(self._cur.close)
        except Exception:
            pass


class AsyncPgConnection:
    """
    Async-compatible connection adapter over a pooled psycopg 3 connection.
    Enables existing FastAPI async routers/services (`await db.execute(...)`) to run
    transparently against Supabase PostgreSQL without blocking the event loop.
    """

    dialect = "postgres"
    is_postgres = True

    def __init__(self, raw_conn: Any, pool: Any = None):
        self._conn = raw_conn
        self._pool = pool
        self._closed = False
        self.row_factory: Any = None

    @property
    def raw(self) -> Any:
        return self._conn

    @property
    def in_transaction(self) -> bool:
        try:
            from psycopg.pq import TransactionStatus

            return self._conn.info.transaction_status != TransactionStatus.IDLE
        except Exception:
            return False

    def execute(self, sql: str, params: Optional[Sequence[Any]] = None) -> _AsyncPgExecuteResult:
        return _AsyncPgExecuteResult(self._conn, sql, params)

    async def executemany(self, sql: str, seq_of_params: Iterable[Sequence[Any]]) -> AsyncPgCursor:
        pg_sql = translate_placeholders(sql)

        def _run() -> AsyncPgCursor:
            cur = self._conn.cursor()
            cur.executemany(pg_sql, seq_of_params)
            return AsyncPgCursor(cur)

        return await asyncio.to_thread(_run)

    async def executescript(self, sql_script: str) -> None:
        def _run() -> None:
            cur = self._conn.cursor()
            cur.execute(sql_script)
            cur.close()

        await asyncio.to_thread(_run)

    async def commit(self) -> None:
        await asyncio.to_thread(self._conn.commit)

    async def rollback(self) -> None:
        await asyncio.to_thread(self._conn.rollback)

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._pool is not None:
            def _release() -> None:
                try:
                    if self.in_transaction:
                        self._conn.rollback()
                except Exception:
                    pass
                self._pool.putconn(self._conn)

            await asyncio.to_thread(_release)
        else:
            await asyncio.to_thread(self._conn.close)

    async def __aenter__(self) -> "AsyncPgConnection":
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        if exc_type is not None:
            await self.rollback()
        else:
            await self.commit()
        await self.close()


def _open_sqlite_sync(db_path: Optional[str] = None) -> sqlite3.Connection:
    path = db_path or settings.SQLITE_DB_PATH
    conn = sqlite3.connect(path, timeout=DEFAULT_CONNECT_TIMEOUT)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = sqlite3.Row
    return conn


@contextmanager
def get_db_conn(db_path: Optional[str] = None) -> Generator[SyncDBConnection, None, None]:
    """
    Synchronous atomic transaction context manager.
    Commits on normal exit, rolls back on exception, and always releases the connection.
    Uses PostgreSQL pool when DATABASE_URL is configured; otherwise SQLite WAL fallback.
    """
    if is_postgres():
        pool = get_pool()
        raw_conn = pool.getconn()
        wrapper = SyncDBConnection(raw_conn, dialect="postgres")
        try:
            yield wrapper
            raw_conn.commit()
        except Exception:
            try:
                raw_conn.rollback()
            except Exception:
                pass
            raise
        finally:
            pool.putconn(raw_conn)
    else:
        raw_conn = _open_sqlite_sync(db_path)
        wrapper = SyncDBConnection(raw_conn, dialect="sqlite")
        try:
            yield wrapper
            raw_conn.commit()
        except Exception:
            try:
                raw_conn.rollback()
            except Exception:
                pass
            raise
        finally:
            raw_conn.close()


async def open_async_db_connection(db_path: Optional[str] = None) -> Any:
    """
    Open an async connection for either PostgreSQL (AsyncPgConnection) or SQLite (aiosqlite).
    Caller is responsible for closing the returned connection.
    """
    if is_postgres():
        pool = get_pool()
        raw_conn = await asyncio.to_thread(pool.getconn)
        return AsyncPgConnection(raw_conn, pool=pool)

    import aiosqlite

    path = db_path or settings.SQLITE_DB_PATH
    conn = await aiosqlite.connect(path, timeout=DEFAULT_CONNECT_TIMEOUT)
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = aiosqlite.Row
    return conn


@asynccontextmanager
async def get_async_db_conn(db_path: Optional[str] = None) -> AsyncGenerator[Any, None]:
    """
    Async atomic transaction context manager.
    Commits on normal exit, rolls back on exception, and always closes/releases the connection.
    """
    conn = await open_async_db_connection(db_path)
    try:
        yield conn
        await conn.commit()
    except Exception:
        try:
            await conn.rollback()
        except Exception:
            pass
        raise
    finally:
        await conn.close()


def _get_sqlite_schema_path() -> Path:
    return Path(__file__).resolve().parent.parent / "models" / "schema.sql"


def _get_postgres_migration_path() -> Path:
    # apps/api/app/core/db.py -> repo root -> supabase/migrations/001_vyaparvoice_postgres.sql
    return (
        Path(__file__).resolve().parents[4]
        / "supabase"
        / "migrations"
        / "001_vyaparvoice_postgres.sql"
    )


def ensure_sqlite_schema_sync(db_path: Optional[str] = None) -> None:
    """Idempotently initialize SQLite schema and apply parity migrations."""
    conn = _open_sqlite_sync(db_path)
    try:
        schema_path = _get_sqlite_schema_path()
        if schema_path.exists():
            conn.executescript(schema_path.read_text(encoding="utf-8"))
        apply_migrations_sync(conn)
        conn.commit()
    finally:
        conn.close()


def ensure_postgres_schema_sync(conn: Optional[SyncDBConnection] = None) -> None:
    """Idempotently apply supabase/migrations/001_vyaparvoice_postgres.sql on PostgreSQL."""
    migration_path = _get_postgres_migration_path()
    if not migration_path.exists():
        raise FileNotFoundError(f"PostgreSQL migration file missing: {migration_path}")
    ddl_sql = migration_path.read_text(encoding="utf-8")

    if conn is not None:
        cur = conn.raw.cursor()
        try:
            cur.execute(ddl_sql)
        finally:
            cur.close()
        conn.commit()
        return

    with get_db_conn() as managed_conn:
        cur = managed_conn.raw.cursor()
        try:
            cur.execute(ddl_sql)
        finally:
            cur.close()


def init_db_sync(db_path: Optional[str] = None) -> str:
    """Initialize active database backend schema idempotently (sync). Returns backend name."""
    if is_postgres():
        logger.info("Initializing PostgreSQL schema from migration file...")
        ensure_postgres_schema_sync()
        return "postgres"
    logger.info("Initializing SQLite WAL schema and migrations...")
    ensure_sqlite_schema_sync(db_path)
    return "sqlite"


async def init_db(db_path: Optional[str] = None) -> str:
    """Initialize active database backend schema idempotently (async). Returns backend name."""
    if is_postgres():
        logger.info("Initializing PostgreSQL schema from migration file...")
        await asyncio.to_thread(ensure_postgres_schema_sync)
        return "postgres"

    logger.info("Initializing SQLite WAL schema and migrations...")
    conn = await open_async_db_connection(db_path)
    try:
        # Run migrations first so legacy pre-multi-tenant SQLite DBs get `shop_id`
        # columns added before schema.sql creates indexes on them.
        await apply_migrations(conn)
        schema_path = _get_sqlite_schema_path()
        if schema_path.exists():
            await conn.executescript(schema_path.read_text(encoding="utf-8"))
        await conn.commit()
        await apply_migrations(conn)
    finally:
        await conn.close()
    return "sqlite"


async def close_db() -> None:
    """Release shared database resources on shutdown."""
    await asyncio.to_thread(close_pool)
