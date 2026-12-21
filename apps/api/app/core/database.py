import os
import sqlite3
from typing import Any, AsyncGenerator
import aiosqlite

from apps.api.app.core.config import settings
from apps.api.app.core.db import (
    DEFAULT_CONNECT_TIMEOUT,
    ensure_postgres_schema_sync,
    is_postgres,
    open_async_db_connection,
    _open_sqlite_sync,
)
from apps.api.app.core.migrations import apply_migrations


def init_sqlite_sync_conn(db_path: str = None) -> sqlite3.Connection:
    """Creates a synchronous sqlite3 connection with WAL mode and foreign keys enabled."""
    return _open_sqlite_sync(db_path)


async def get_db_connection(db_path: str = None) -> Any:
    """
    Creates an async database connection.
    - When DATABASE_URL targets PostgreSQL (and no explicit sqlite db_path override is passed),
      returns a pooled AsyncPgConnection adapter supporting `?` -> `%s` translation.
    - Otherwise returns an aiosqlite.Connection with 30s timeout, WAL mode, and foreign keys ON.
    """
    if db_path is None and is_postgres():
        return await open_async_db_connection()

    path = db_path or settings.SQLITE_DB_PATH
    conn = await aiosqlite.connect(path, timeout=DEFAULT_CONNECT_TIMEOUT)
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = aiosqlite.Row
    return conn


async def get_db() -> AsyncGenerator[Any, None]:
    """Dependency for FastAPI route handlers."""
    conn = await get_db_connection()
    try:
        yield conn
    finally:
        await conn.close()


async def init_db_schema(conn: Any) -> None:
    """Initializes all standard tables and applies idempotent migrations."""
    if getattr(conn, "is_postgres", False):
        import asyncio

        await asyncio.to_thread(ensure_postgres_schema_sync, None)
        return

    schema_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), "models", "schema.sql")
    if os.path.exists(schema_path):
        with open(schema_path, "r", encoding="utf-8") as f:
            schema_sql = f.read()
        await conn.executescript(schema_sql)
    else:
        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sync_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT,
                shop_id TEXT NOT NULL DEFAULT 'demo-shop',
                status TEXT DEFAULT 'pending',
                attempts INTEGER DEFAULT 0,
                last_error TEXT,
                updated_at TEXT
            );
            """
        )
    await conn.commit()
    await apply_migrations(conn)
