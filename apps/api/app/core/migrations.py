"""
Idempotent SQLite schema migrations (sync & async) for VyaparVoice.
Handles additive column migrations on stores/skus and conditional table-rebuild
for sku_batches to make expiry_date nullable and add returned_qty.
"""

import sqlite3
from typing import Dict, List, Set, Tuple
import aiosqlite

# Additive column migrations keyed by table name -> [(column_name, column_def)]
COLUMN_MIGRATIONS: Dict[str, List[Tuple[str, str]]] = {
    "stores": [
        ("allow_negative_stock", "INTEGER NOT NULL DEFAULT 0"),
        ("token_version", "INTEGER NOT NULL DEFAULT 1"),
    ],
    "otp_challenges": [
        ("salt", "TEXT NOT NULL DEFAULT ''"),
        ("attempts", "INTEGER NOT NULL DEFAULT 0"),
        ("created_at", "TEXT NOT NULL DEFAULT ''"),
    ],
    "skus": [
        ("price_basis_qty", "INTEGER NOT NULL DEFAULT 1"),
        ("strength", "TEXT"),
        ("dosage_form", "TEXT"),
        ("is_perishable", "INTEGER NOT NULL DEFAULT 0"),
    ],
    "ledger_events": [
        ("hash_version", "INTEGER NOT NULL DEFAULT 1"),
    ],
    "receipts": [
        ("client_receipt_id", "TEXT"),
        ("customer_name", "TEXT"),
    ],
    "sync_outbox": [
        ("next_attempt_at", "TEXT"),
        ("claimed_at", "TEXT"),
        ("last_error", "TEXT"),
        ("created_at", "TEXT"),
    ],
}

POST_COLUMN_INDEX_DDL: Tuple[str, ...] = (
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_client_receipt_id ON receipts(store_id, client_receipt_id) WHERE client_receipt_id IS NOT NULL;",
    "CREATE INDEX IF NOT EXISTS idx_receipts_store_created_id ON receipts(store_id, created_at DESC, id DESC);",
    "CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_next_attempt ON sync_outbox(status, next_attempt_at);",
)

LEDGER_MIGRATION_DDL: Tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS ledger_anchor (
        store_id TEXT PRIMARY KEY,
        last_seq_id INTEGER NOT NULL,
        last_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
    );
    """,
    "CREATE INDEX IF NOT EXISTS idx_ledger_anchor_store ON ledger_anchor(store_id);",
    """
    CREATE TRIGGER IF NOT EXISTS prevent_ledger_events_update
    BEFORE UPDATE ON ledger_events
    BEGIN
        SELECT RAISE(ABORT, 'ledger_events is append-only: UPDATE operations are strictly prohibited');
    END;
    """,
    """
    CREATE TRIGGER IF NOT EXISTS prevent_ledger_events_delete
    BEFORE DELETE ON ledger_events
    BEGIN
        SELECT RAISE(ABORT, 'ledger_events is append-only: DELETE operations are strictly prohibited');
    END;
    """,
)

AUTH_MIGRATION_DDL: Tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS auth_attempts (
        phone TEXT PRIMARY KEY,
        ip TEXT,
        failures INTEGER NOT NULL DEFAULT 0,
        locked_until REAL,
        last_attempt REAL NOT NULL
    );
    """,
    "CREATE INDEX IF NOT EXISTS idx_auth_attempts_phone ON auth_attempts(phone);",
    "CREATE INDEX IF NOT EXISTS idx_auth_attempts_ip ON auth_attempts(ip);",
    """
    CREATE TABLE IF NOT EXISTS otp_rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT NOT NULL,
        ip TEXT,
        requested_at REAL NOT NULL
    );
    """,
    "CREATE INDEX IF NOT EXISTS idx_otp_rate_phone ON otp_rate_limits(phone);",
    "CREATE INDEX IF NOT EXISTS idx_otp_rate_ip ON otp_rate_limits(ip);",
)

SKU_BATCHES_NEW_DDL = """
CREATE TABLE sku_batches_new (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL,
    batch_no TEXT NOT NULL,
    expiry_date TEXT,
    qty_base REAL NOT NULL,
    mrp_paise INTEGER NOT NULL,
    distributor_name TEXT,
    returned_flag INTEGER DEFAULT 0,
    returned_qty REAL NOT NULL DEFAULT 0.0,
    FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE
);
"""

SKU_BATCHES_INDEXES_DDL: Tuple[str, ...] = (
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_sku_id ON sku_batches(sku_id);",
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_expiry ON sku_batches(expiry_date);",
)


def _build_sku_batches_copy_sql(existing_cols: Set[str]) -> str:
    returned_qty_expr = (
        "COALESCE(returned_qty, 0.0)" if "returned_qty" in existing_cols else "0.0"
    )
    return f"""
    INSERT INTO sku_batches_new (
        id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag, returned_qty
    )
    SELECT
        id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, COALESCE(returned_flag, 0), {returned_qty_expr}
    FROM sku_batches;
    """


def apply_migrations_sync(conn: sqlite3.Connection) -> None:
    """Apply idempotent schema migrations synchronously on a sqlite3 connection."""
    for ddl in AUTH_MIGRATION_DDL:
        conn.execute(ddl)
    for ddl in LEDGER_MIGRATION_DDL:
        conn.execute(ddl)
    if conn.in_transaction:
        conn.commit()

    for table_name, columns in COLUMN_MIGRATIONS.items():
        info = conn.execute(f"PRAGMA table_info({table_name});").fetchall()
        if not info:
            continue
        existing_cols = {row[1] for row in info}
        for col_name, col_def in columns:
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def};")
        if conn.in_transaction:
            conn.commit()

    for idx_sql in POST_COLUMN_INDEX_DDL:
        conn.execute(idx_sql)
    if conn.in_transaction:
        conn.commit()

    batch_info = conn.execute("PRAGMA table_info(sku_batches);").fetchall()
    if not batch_info:
        return

    existing_batch_cols = {row[1] for row in batch_info}
    expiry_col = next((row for row in batch_info if row[1] == "expiry_date"), None)

    if expiry_col is not None and expiry_col[3] == 1:
        if conn.in_transaction:
            conn.commit()
        conn.execute("PRAGMA foreign_keys=OFF;")
        try:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute("DROP TABLE IF EXISTS sku_batches_new;")
            conn.execute(SKU_BATCHES_NEW_DDL)
            conn.execute(_build_sku_batches_copy_sql(existing_batch_cols))
            conn.execute("DROP TABLE sku_batches;")
            conn.execute("ALTER TABLE sku_batches_new RENAME TO sku_batches;")
            for idx_sql in SKU_BATCHES_INDEXES_DDL:
                conn.execute(idx_sql)
            fk_rows = conn.execute("PRAGMA foreign_key_check(sku_batches);").fetchall()
            if fk_rows:
                raise RuntimeError(
                    f"Foreign key violation after sku_batches migration: {fk_rows}"
                )
            conn.commit()
        except Exception:
            if conn.in_transaction:
                conn.rollback()
            raise
        finally:
            conn.execute("PRAGMA foreign_keys=ON;")
    elif "returned_qty" not in existing_batch_cols:
        conn.execute(
            "ALTER TABLE sku_batches ADD COLUMN returned_qty REAL NOT NULL DEFAULT 0.0;"
        )
        if conn.in_transaction:
            conn.commit()


async def apply_migrations(conn: aiosqlite.Connection) -> None:
    """Apply idempotent schema migrations asynchronously on an aiosqlite connection."""
    for ddl in AUTH_MIGRATION_DDL:
        await conn.execute(ddl)
    for ddl in LEDGER_MIGRATION_DDL:
        await conn.execute(ddl)
    if conn.in_transaction:
        await conn.commit()

    for table_name, columns in COLUMN_MIGRATIONS.items():
        cursor = await conn.execute(f"PRAGMA table_info({table_name});")
        info = await cursor.fetchall()
        if not info:
            continue
        existing_cols = {row[1] for row in info}
        for col_name, col_def in columns:
            if col_name not in existing_cols:
                await conn.execute(
                    f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def};"
                )
        if conn.in_transaction:
            await conn.commit()

    for idx_sql in POST_COLUMN_INDEX_DDL:
        await conn.execute(idx_sql)
    if conn.in_transaction:
        await conn.commit()

    batch_cursor = await conn.execute("PRAGMA table_info(sku_batches);")
    batch_info = await batch_cursor.fetchall()
    if not batch_info:
        return

    existing_batch_cols = {row[1] for row in batch_info}
    expiry_col = next((row for row in batch_info if row[1] == "expiry_date"), None)

    if expiry_col is not None and expiry_col[3] == 1:
        if conn.in_transaction:
            await conn.commit()
        await conn.execute("PRAGMA foreign_keys=OFF;")
        try:
            await conn.execute("BEGIN IMMEDIATE;")
            await conn.execute("DROP TABLE IF EXISTS sku_batches_new;")
            await conn.execute(SKU_BATCHES_NEW_DDL)
            await conn.execute(_build_sku_batches_copy_sql(existing_batch_cols))
            await conn.execute("DROP TABLE sku_batches;")
            await conn.execute("ALTER TABLE sku_batches_new RENAME TO sku_batches;")
            for idx_sql in SKU_BATCHES_INDEXES_DDL:
                await conn.execute(idx_sql)
            fk_cursor = await conn.execute("PRAGMA foreign_key_check(sku_batches);")
            fk_rows = await fk_cursor.fetchall()
            if fk_rows:
                raise RuntimeError(
                    f"Foreign key violation after sku_batches migration: {fk_rows}"
                )
            await conn.commit()
        except Exception:
            if conn.in_transaction:
                await conn.rollback()
            raise
        finally:
            await conn.execute("PRAGMA foreign_keys=ON;")
    elif "returned_qty" not in existing_batch_cols:
        await conn.execute(
            "ALTER TABLE sku_batches ADD COLUMN returned_qty REAL NOT NULL DEFAULT 0.0;"
        )
        if conn.in_transaction:
            await conn.commit()
