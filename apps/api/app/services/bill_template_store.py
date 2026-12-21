"""Dual-dialect (SQLite WAL / PostgreSQL) per-shop Distributor Template Memory for purchase bill OCR parsing."""

from datetime import datetime, timezone
import json
import re
import sqlite3
from typing import Any, Dict, List, Optional, Union

import aiosqlite

from apps.api.app.core.database import get_db_connection, init_sqlite_sync_conn

DbConnection = Union[aiosqlite.Connection, sqlite3.Connection, Any]

DEFAULT_SHOP_ID = "demo-shop"

CREATE_BILL_TEMPLATES_SQL = """
CREATE TABLE IF NOT EXISTS bill_templates (
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    distributor_key TEXT NOT NULL,
    mode TEXT NOT NULL,
    tax_mode TEXT NOT NULL,
    has_pack_col INTEGER DEFAULT 0,
    column_schema_json TEXT NOT NULL,
    column_anchors_json TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (shop_id, distributor_key)
);
"""

_SELECT_TEMPLATE_SQL = """
SELECT
    shop_id,
    distributor_key,
    mode,
    tax_mode,
    has_pack_col,
    column_schema_json,
    column_anchors_json,
    updated_at
FROM bill_templates
WHERE shop_id = ? AND distributor_key = ?
"""

_UPSERT_TEMPLATE_SQL = """
INSERT INTO bill_templates (
    shop_id,
    distributor_key,
    mode,
    tax_mode,
    has_pack_col,
    column_schema_json,
    column_anchors_json,
    updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(shop_id, distributor_key) DO UPDATE SET
    mode = excluded.mode,
    tax_mode = excluded.tax_mode,
    has_pack_col = excluded.has_pack_col,
    column_schema_json = excluded.column_schema_json,
    column_anchors_json = excluded.column_anchors_json,
    updated_at = excluded.updated_at
"""


def _is_postgres_conn(db: Any) -> bool:
    return bool(getattr(db, "is_postgres", False) or getattr(db, "dialect", "") == "postgres")


def _ensure_sqlite_table_sync(conn: Any) -> None:
    """Create bill_templates with composite (shop_id, distributor_key) PK on SQLite only."""
    if _is_postgres_conn(conn):
        return
    conn.execute(CREATE_BILL_TEMPLATES_SQL)
    info = conn.execute("PRAGMA table_info(bill_templates);").fetchall()
    cols = {row[1] if isinstance(row, (tuple, list)) else row["name"] for row in info}
    if "shop_id" not in cols:
        conn.execute(
            "ALTER TABLE bill_templates RENAME TO bill_templates_legacy_tmp;"
        )
        conn.execute(CREATE_BILL_TEMPLATES_SQL)
        conn.execute(
            """
            INSERT INTO bill_templates (
                shop_id, distributor_key, mode, tax_mode, has_pack_col,
                column_schema_json, column_anchors_json, updated_at
            )
            SELECT
                'demo-shop', distributor_key, mode, tax_mode, COALESCE(has_pack_col, 0),
                column_schema_json, column_anchors_json, updated_at
            FROM bill_templates_legacy_tmp;
            """
        )
        conn.execute("DROP TABLE bill_templates_legacy_tmp;")


async def _ensure_sqlite_table_async(conn: Any) -> None:
    """Create bill_templates with composite (shop_id, distributor_key) PK on SQLite only."""
    if _is_postgres_conn(conn):
        return
    await conn.execute(CREATE_BILL_TEMPLATES_SQL)
    cur = await conn.execute("PRAGMA table_info(bill_templates);")
    info = await cur.fetchall()
    cols = {row[1] if isinstance(row, (tuple, list)) else row["name"] for row in info}
    if "shop_id" not in cols:
        await conn.execute(
            "ALTER TABLE bill_templates RENAME TO bill_templates_legacy_tmp;"
        )
        await conn.execute(CREATE_BILL_TEMPLATES_SQL)
        await conn.execute(
            """
            INSERT INTO bill_templates (
                shop_id, distributor_key, mode, tax_mode, has_pack_col,
                column_schema_json, column_anchors_json, updated_at
            )
            SELECT
                'demo-shop', distributor_key, mode, tax_mode, COALESCE(has_pack_col, 0),
                column_schema_json, column_anchors_json, updated_at
            FROM bill_templates_legacy_tmp;
            """
        )
        await conn.execute("DROP TABLE bill_templates_legacy_tmp;")


def normalize_distributor_key(name: str) -> str:
    """Normalize a distributor name into a stable lowercase underscore key."""
    if not name:
        return ""
    return re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")


def _row_to_template_dict(row: Any) -> Dict[str, Any]:
    """Convert a sqlite3/aiosqlite/dict_row row or tuple into a template dictionary."""
    if isinstance(row, (sqlite3.Row, aiosqlite.Row, dict)) or hasattr(row, "keys"):
        shop_id = row["shop_id"] if "shop_id" in row.keys() else DEFAULT_SHOP_ID
        distributor_key = row["distributor_key"]
        mode = row["mode"]
        tax_mode = row["tax_mode"]
        has_pack_col = row["has_pack_col"]
        column_schema_json = row["column_schema_json"]
        column_anchors_json = row["column_anchors_json"]
        updated_at = row["updated_at"]
    else:
        (
            shop_id,
            distributor_key,
            mode,
            tax_mode,
            has_pack_col,
            column_schema_json,
            column_anchors_json,
            updated_at,
        ) = row

    updated_at_val = (
        updated_at.isoformat() if hasattr(updated_at, "isoformat") else updated_at
    )
    return {
        "shop_id": shop_id,
        "distributor_key": distributor_key,
        "mode": mode,
        "tax_mode": tax_mode,
        "has_pack_col": bool(has_pack_col),
        "column_schema": json.loads(column_schema_json) if column_schema_json else [],
        "column_anchors": json.loads(column_anchors_json) if column_anchors_json else None,
        "updated_at": updated_at_val,
    }


def _prepare_upsert_params(
    distributor_name: str,
    mode: str,
    tax_mode: str,
    has_pack_col: bool,
    column_schema: List[Any],
    column_anchors: Optional[Dict[str, Any]] = None,
    shop_id: str = DEFAULT_SHOP_ID,
) -> tuple[str, tuple[Any, ...]]:
    distributor_key = normalize_distributor_key(distributor_name)
    if not distributor_key:
        raise ValueError("distributor_name must contain at least one alphanumeric character")

    resolved_shop_id = (shop_id or DEFAULT_SHOP_ID).strip() or DEFAULT_SHOP_ID
    now_iso = datetime.now(timezone.utc).isoformat()
    params = (
        resolved_shop_id,
        distributor_key,
        mode,
        tax_mode,
        1 if has_pack_col else 0,
        json.dumps(column_schema),
        json.dumps(column_anchors) if column_anchors is not None else None,
        now_iso,
    )
    return distributor_key, params


def get_template_sync(
    db: Optional[sqlite3.Connection],
    distributor_name: str,
    shop_id: str = DEFAULT_SHOP_ID,
) -> Optional[Dict[str, Any]]:
    """Synchronously fetch a saved bill template by (shop_id, distributor_name)."""
    distributor_key = normalize_distributor_key(distributor_name)
    if not distributor_key:
        return None
    resolved_shop_id = (shop_id or DEFAULT_SHOP_ID).strip() or DEFAULT_SHOP_ID

    owns_conn = db is None
    conn = init_sqlite_sync_conn() if owns_conn else db
    try:
        _ensure_sqlite_table_sync(conn)
        cursor = conn.execute(_SELECT_TEMPLATE_SQL, (resolved_shop_id, distributor_key))
        row = cursor.fetchone()
        return _row_to_template_dict(row) if row is not None else None
    finally:
        if owns_conn:
            conn.close()


def upsert_template_sync(
    db: Optional[sqlite3.Connection],
    distributor_name: str,
    mode: str,
    tax_mode: str,
    has_pack_col: bool,
    column_schema: list,
    column_anchors: Optional[dict] = None,
    auto_commit: bool = True,
    shop_id: str = DEFAULT_SHOP_ID,
) -> str:
    """Synchronously insert or update a per-shop distributor bill template and return its key."""
    distributor_key, params = _prepare_upsert_params(
        distributor_name=distributor_name,
        mode=mode,
        tax_mode=tax_mode,
        has_pack_col=has_pack_col,
        column_schema=column_schema,
        column_anchors=column_anchors,
        shop_id=shop_id,
    )

    owns_conn = db is None
    conn = init_sqlite_sync_conn() if owns_conn else db
    try:
        _ensure_sqlite_table_sync(conn)
        conn.execute(_UPSERT_TEMPLATE_SQL, params)
        if owns_conn or auto_commit:
            conn.commit()
        return distributor_key
    finally:
        if owns_conn:
            conn.close()


async def get_template(
    db: Optional[DbConnection],
    distributor_name: str,
    shop_id: str = DEFAULT_SHOP_ID,
) -> Optional[Dict[str, Any]]:
    """Fetch a saved bill template by (shop_id, distributor_name) (supports aiosqlite, sqlite3, Postgres adapter, or None)."""
    if isinstance(db, sqlite3.Connection):
        return get_template_sync(db, distributor_name, shop_id=shop_id)

    distributor_key = normalize_distributor_key(distributor_name)
    if not distributor_key:
        return None
    resolved_shop_id = (shop_id or DEFAULT_SHOP_ID).strip() or DEFAULT_SHOP_ID

    owns_conn = db is None
    conn = await get_db_connection() if owns_conn else db
    try:
        await _ensure_sqlite_table_async(conn)
        cursor = await conn.execute(_SELECT_TEMPLATE_SQL, (resolved_shop_id, distributor_key))
        row = await cursor.fetchone()
        return _row_to_template_dict(row) if row is not None else None
    finally:
        if owns_conn:
            await conn.close()


async def upsert_template(
    db: Optional[DbConnection],
    distributor_name: str,
    mode: str,
    tax_mode: str,
    has_pack_col: bool,
    column_schema: list,
    column_anchors: Optional[dict] = None,
    auto_commit: bool = True,
    shop_id: str = DEFAULT_SHOP_ID,
) -> str:
    """Insert or update a per-shop distributor bill template and return its normalized distributor_key."""
    if isinstance(db, sqlite3.Connection):
        return upsert_template_sync(
            db=db,
            distributor_name=distributor_name,
            mode=mode,
            tax_mode=tax_mode,
            has_pack_col=has_pack_col,
            column_schema=column_schema,
            column_anchors=column_anchors,
            auto_commit=auto_commit,
            shop_id=shop_id,
        )

    distributor_key, params = _prepare_upsert_params(
        distributor_name=distributor_name,
        mode=mode,
        tax_mode=tax_mode,
        has_pack_col=has_pack_col,
        column_schema=column_schema,
        column_anchors=column_anchors,
        shop_id=shop_id,
    )

    owns_conn = db is None
    conn = await get_db_connection() if owns_conn else db
    try:
        await _ensure_sqlite_table_async(conn)
        await conn.execute(_UPSERT_TEMPLATE_SQL, params)
        if owns_conn or auto_commit:
            await conn.commit()
        return distributor_key
    finally:
        if owns_conn:
            await conn.close()
