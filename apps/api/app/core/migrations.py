"""
Idempotent SQLite schema migrations (sync & async) for VyaparVoice.
Handles:
- Multi-tenant `shops` table + default `demo-shop` seed
- Additive `shop_id` column migrations across all tenant tables
- Composite PK `(shop_id, distributor_key)` rebuild on `bill_templates`
- Additive column migrations on stores/skus/receipts/ledger_events/sync_outbox
- Conditional table-rebuild for `sku_batches` to make expiry_date nullable and add returned_qty + shop_id
"""

import sqlite3
from typing import Dict, List, Set, Tuple
import aiosqlite

# Multi-tenant shops registry + default demo-shop seed
SHOPS_MIGRATION_DDL: Tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS shops (
        id TEXT PRIMARY KEY,
        owner_auth_id TEXT UNIQUE NOT NULL,
        email TEXT NOT NULL,
        full_name TEXT,
        avatar_url TEXT,
        shop_name TEXT,
        shop_phone TEXT,
        store_mode TEXT NOT NULL DEFAULT 'kirana' CHECK (store_mode IN ('kirana', 'medical', 'electrical')),
        pin_hash TEXT,
        onboarding_completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    """,
    "CREATE INDEX IF NOT EXISTS idx_shops_owner_auth ON shops(owner_auth_id);",
    """
    INSERT OR IGNORE INTO shops (
        id, owner_auth_id, email, full_name, shop_name, store_mode, onboarding_completed, created_at, updated_at
    ) VALUES (
        'demo-shop', 'demo-shop-owner', 'demo@vyaparvoice.local', 'Demo Owner', 'Demo Store', 'kirana', 1, '2026-11-23T08:00:00Z', '2026-11-23T08:00:00Z'
    );
    """,
)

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
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
        ("price_basis_qty", "INTEGER NOT NULL DEFAULT 1"),
        ("hsn_code", "TEXT"),
        ("strength", "TEXT"),
        ("dosage_form", "TEXT"),
        ("is_perishable", "INTEGER NOT NULL DEFAULT 0"),
    ],
    "sku_batches": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
    ],
    "khata_customers": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
    ],
    "ledger_events": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
        ("hash_version", "INTEGER NOT NULL DEFAULT 1"),
    ],
    "ledger_anchor": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
    ],
    "receipts": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
        ("client_receipt_id", "TEXT"),
        ("customer_name", "TEXT"),
    ],
    "sync_outbox": [
        ("shop_id", "TEXT NOT NULL DEFAULT 'demo-shop'"),
        ("next_attempt_at", "TEXT"),
        ("claimed_at", "TEXT"),
        ("last_error", "TEXT"),
        ("created_at", "TEXT"),
    ],
}

POST_COLUMN_INDEX_DDL: Tuple[str, ...] = (
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_client_receipt_id ON receipts(store_id, client_receipt_id) WHERE client_receipt_id IS NOT NULL;",
    "CREATE INDEX IF NOT EXISTS idx_receipts_store_created_id ON receipts(store_id, created_at DESC, id DESC);",
    "CREATE INDEX IF NOT EXISTS idx_receipts_shop_id ON receipts(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_receipts_shop_created_id ON receipts(shop_id, created_at DESC, id DESC);",
    "CREATE INDEX IF NOT EXISTS idx_skus_shop_id ON skus(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_skus_shop_mode ON skus(shop_id, mode);",
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_shop_id ON sku_batches(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_khata_customers_shop_id ON khata_customers(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_id ON ledger_events(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_seq ON ledger_events(shop_id, seq_id);",
    "CREATE INDEX IF NOT EXISTS idx_ledger_anchor_shop_id ON ledger_anchor(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_id ON sync_outbox(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_status ON sync_outbox(shop_id, status);",
    "CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_next_attempt ON sync_outbox(status, next_attempt_at);",
)

LEDGER_MIGRATION_DDL: Tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS ledger_anchor (
        store_id TEXT PRIMARY KEY,
        shop_id TEXT NOT NULL DEFAULT 'demo-shop',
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

BILL_TEMPLATES_NEW_DDL = """
CREATE TABLE bill_templates_new (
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

SKU_BATCHES_NEW_DDL = """
CREATE TABLE sku_batches_new (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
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
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_shop_id ON sku_batches(shop_id);",
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_sku_id ON sku_batches(sku_id);",
    "CREATE INDEX IF NOT EXISTS idx_sku_batches_expiry ON sku_batches(expiry_date);",
)


def _build_sku_batches_copy_sql(existing_cols: Set[str]) -> str:
    returned_qty_expr = (
        "COALESCE(returned_qty, 0.0)" if "returned_qty" in existing_cols else "0.0"
    )
    shop_id_expr = (
        "COALESCE(shop_id, 'demo-shop')" if "shop_id" in existing_cols else "'demo-shop'"
    )
    return f"""
    INSERT INTO sku_batches_new (
        id, shop_id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag, returned_qty
    )
    SELECT
        id, {shop_id_expr}, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, COALESCE(returned_flag, 0), {returned_qty_expr}
    FROM sku_batches;
    """


def _build_bill_templates_copy_sql(existing_cols: Set[str]) -> str:
    shop_id_expr = (
        "COALESCE(shop_id, 'demo-shop')" if "shop_id" in existing_cols else "'demo-shop'"
    )
    anchors_expr = (
        "column_anchors_json" if "column_anchors_json" in existing_cols else "NULL"
    )
    return f"""
    INSERT INTO bill_templates_new (
        shop_id, distributor_key, mode, tax_mode, has_pack_col, column_schema_json, column_anchors_json, updated_at
    )
    SELECT
        {shop_id_expr}, distributor_key, mode, tax_mode, COALESCE(has_pack_col, 0), column_schema_json, {anchors_expr}, updated_at
    FROM bill_templates;
    """


def _table_exists_sync(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?;",
        (table_name,),
    ).fetchone()
    return row is not None


async def _table_exists_async(conn: aiosqlite.Connection, table_name: str) -> bool:
    cursor = await conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?;",
        (table_name,),
    )
    return (await cursor.fetchone()) is not None


def _migrate_bill_templates_sync(conn: sqlite3.Connection) -> None:
    info = conn.execute("PRAGMA table_info(bill_templates);").fetchall()
    if not info:
        conn.execute(
            """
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
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        if conn.in_transaction:
            conn.commit()
        return

    existing_cols = {row[1] for row in info}
    pk_cols = [row[1] for row in sorted((r for r in info if r[5] > 0), key=lambda r: r[5])]
    if "shop_id" in existing_cols and pk_cols == ["shop_id", "distributor_key"]:
        conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        if conn.in_transaction:
            conn.commit()
        return

    if conn.in_transaction:
        conn.commit()
    try:
        conn.execute("BEGIN IMMEDIATE;")
        conn.execute("DROP TABLE IF EXISTS bill_templates_new;")
        conn.execute(BILL_TEMPLATES_NEW_DDL)
        conn.execute(_build_bill_templates_copy_sql(existing_cols))
        conn.execute("DROP TABLE bill_templates;")
        conn.execute("ALTER TABLE bill_templates_new RENAME TO bill_templates;")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        conn.commit()
    except Exception:
        if conn.in_transaction:
            conn.rollback()
        raise


async def _migrate_bill_templates_async(conn: aiosqlite.Connection) -> None:
    cursor = await conn.execute("PRAGMA table_info(bill_templates);")
    info = await cursor.fetchall()
    if not info:
        await conn.execute(
            """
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
        )
        await conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        if conn.in_transaction:
            await conn.commit()
        return

    existing_cols = {row[1] for row in info}
    pk_cols = [row[1] for row in sorted((r for r in info if r[5] > 0), key=lambda r: r[5])]
    if "shop_id" in existing_cols and pk_cols == ["shop_id", "distributor_key"]:
        await conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        if conn.in_transaction:
            await conn.commit()
        return

    if conn.in_transaction:
        await conn.commit()
    try:
        await conn.execute("BEGIN IMMEDIATE;")
        await conn.execute("DROP TABLE IF EXISTS bill_templates_new;")
        await conn.execute(BILL_TEMPLATES_NEW_DDL)
        await conn.execute(_build_bill_templates_copy_sql(existing_cols))
        await conn.execute("DROP TABLE bill_templates;")
        await conn.execute("ALTER TABLE bill_templates_new RENAME TO bill_templates;")
        await conn.execute("CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);")
        await conn.commit()
    except Exception:
        if conn.in_transaction:
            await conn.rollback()
        raise


def apply_migrations_sync(conn: sqlite3.Connection) -> None:
    """Apply idempotent schema migrations synchronously on a sqlite3 connection."""
    for ddl in SHOPS_MIGRATION_DDL:
        conn.execute(ddl)
    for ddl in AUTH_MIGRATION_DDL:
        conn.execute(ddl)
    if _table_exists_sync(conn, "ledger_events"):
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
        table_token = idx_sql.split(" ON ", 1)[1].split("(", 1)[0].strip()
        if _table_exists_sync(conn, table_token):
            conn.execute(idx_sql)
    if conn.in_transaction:
        conn.commit()

    _migrate_bill_templates_sync(conn)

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
    for ddl in SHOPS_MIGRATION_DDL:
        await conn.execute(ddl)
    for ddl in AUTH_MIGRATION_DDL:
        await conn.execute(ddl)
    if await _table_exists_async(conn, "ledger_events"):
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
        table_token = idx_sql.split(" ON ", 1)[1].split("(", 1)[0].strip()
        if await _table_exists_async(conn, table_token):
            await conn.execute(idx_sql)
    if conn.in_transaction:
        await conn.commit()

    await _migrate_bill_templates_async(conn)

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
