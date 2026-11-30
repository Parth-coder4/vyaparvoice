import sqlite3
import aiosqlite
from typing import AsyncGenerator
from apps.api.app.core.config import settings
from apps.api.app.core.migrations import apply_migrations

# Enforce 30.0s connect timeout for SQLite WAL concurrency
DEFAULT_CONNECT_TIMEOUT = 30.0


def init_sqlite_sync_conn(db_path: str = None) -> sqlite3.Connection:
    """Creates a synchronous sqlite3 connection with WAL mode and foreign keys enabled."""
    path = db_path or settings.SQLITE_DB_PATH
    conn = sqlite3.connect(path, timeout=DEFAULT_CONNECT_TIMEOUT)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = sqlite3.Row
    return conn


async def get_db_connection(db_path: str = None) -> aiosqlite.Connection:
    """Creates an async aiosqlite connection with 30s timeout, WAL mode and foreign keys enabled."""
    path = db_path or settings.SQLITE_DB_PATH
    # aiosqlite takes timeout parameter in seconds
    conn = await aiosqlite.connect(path, timeout=DEFAULT_CONNECT_TIMEOUT)
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = aiosqlite.Row
    return conn


async def get_db() -> AsyncGenerator[aiosqlite.Connection, None]:
    """Dependency for FastAPI route handlers."""
    conn = await get_db_connection()
    try:
        yield conn
    finally:
        await conn.close()


async def init_db_schema(conn: aiosqlite.Connection) -> None:
    """Initializes all standard tables from schema.sql if not already created."""
    import os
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
                status TEXT DEFAULT 'pending',
                attempts INTEGER DEFAULT 0,
                last_error TEXT,
                updated_at TEXT
            );
            """
        )
    await conn.commit()
    await apply_migrations(conn)
