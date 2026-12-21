-- apps/api/app/models/schema.sql
-- VyaparVoice v2.0 SQLite Database Schema (Multi-Tenant Parity with PostgreSQL)

-- 0. shops (Multi-tenant shop registry linked to Supabase Auth users)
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

-- Seed default demo-shop idempotently (anchored to demo reference date)
INSERT OR IGNORE INTO shops (
    id, owner_auth_id, email, full_name, shop_name, store_mode, onboarding_completed, created_at, updated_at
) VALUES (
    'demo-shop', 'demo-shop-owner', 'demo@vyaparvoice.local', 'Demo Owner', 'Demo Store', 'kirana', 1, '2026-11-23T08:00:00Z', '2026-11-23T08:00:00Z'
);

-- 1. stores (Legacy store table retained for compatibility & FK parity)
CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY,
    shop_name TEXT NOT NULL,
    city TEXT NOT NULL,
    owner_phone TEXT,
    device_key TEXT,
    pin_hash TEXT,
    active_mode TEXT DEFAULT 'kirana',
    gstin TEXT,
    fssai_no TEXT,
    drug_license_no TEXT,
    bis_id TEXT,
    bt_printer_enabled INTEGER DEFAULT 0,
    bt_scale_enabled INTEGER DEFAULT 0,
    allow_negative_stock INTEGER NOT NULL DEFAULT 0,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

-- 2. otp_challenges
CREATE TABLE IF NOT EXISTS otp_challenges (
    phone TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    salt TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    verified INTEGER DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ''
);

-- 3. skus
CREATE TABLE IF NOT EXISTS skus (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    store_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    name TEXT NOT NULL,
    hinglish_aliases_json TEXT DEFAULT '[]',
    salt_name TEXT,
    schedule_class TEXT DEFAULT 'NONE',
    base_unit TEXT NOT NULL,
    pack_unit TEXT NOT NULL,
    pack_size REAL DEFAULT 1.0,
    -- mrp_paise is the price for price_basis_qty base units (e.g., 29600 paise per 1000 g)
    mrp_paise INTEGER NOT NULL,
    price_basis_qty INTEGER NOT NULL DEFAULT 1,
    cost_paise INTEGER NOT NULL,
    gst_rate_bps INTEGER DEFAULT 0,
    hsn_code TEXT,
    warranty_months INTEGER DEFAULT 0,
    barcode TEXT,
    reorder_level REAL DEFAULT 0.0,
    velocity_score INTEGER DEFAULT 0,
    stock_base_qty REAL DEFAULT 0.0,
    strength TEXT,
    dosage_form TEXT,
    is_perishable INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 4. sku_batches
CREATE TABLE IF NOT EXISTS sku_batches (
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

-- 5. khata_customers
CREATE TABLE IF NOT EXISTS khata_customers (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    store_id TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    balance_paise INTEGER DEFAULT 0,
    last_tx_at TEXT,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 6. receipts
CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    store_id TEXT NOT NULL,
    client_receipt_id TEXT,
    mode TEXT NOT NULL,
    customer_id TEXT,
    customer_name TEXT,
    payment_mode TEXT NOT NULL,
    track TEXT NOT NULL,
    items_json TEXT NOT NULL,
    subtotal_paise INTEGER NOT NULL,
    gst_paise INTEGER NOT NULL,
    total_paise INTEGER NOT NULL,
    prev_due_paise INTEGER DEFAULT 0,
    new_due_paise INTEGER DEFAULT 0,
    ledger_event_id TEXT,
    event_hash TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 7. ledger_events
CREATE TABLE IF NOT EXISTS ledger_events (
    seq_id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT UNIQUE NOT NULL,
    event_type TEXT NOT NULL,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    store_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    event_hash TEXT NOT NULL,
    hash_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 7b. ledger_anchor (Tamper-proof head anchor)
CREATE TABLE IF NOT EXISTS ledger_anchor (
    store_id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    last_seq_id INTEGER NOT NULL,
    last_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 8. sync_outbox
CREATE TABLE IF NOT EXISTS sync_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop',
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'in_flight', 'synced', 'failed')),
    attempts INTEGER DEFAULT 0,
    next_attempt_at TEXT,
    claimed_at TEXT,
    last_error TEXT,
    created_at TEXT,
    updated_at TEXT
);

-- 9. auth_attempts
CREATE TABLE IF NOT EXISTS auth_attempts (
    phone TEXT PRIMARY KEY,
    ip TEXT,
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until REAL,
    last_attempt REAL NOT NULL
);

-- 10. otp_rate_limits
CREATE TABLE IF NOT EXISTS otp_rate_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL,
    ip TEXT,
    requested_at REAL NOT NULL
);

-- Indexes for performance & multi-tenant lookups
CREATE INDEX IF NOT EXISTS idx_shops_owner_auth ON shops(owner_auth_id);
CREATE INDEX IF NOT EXISTS idx_skus_shop_id ON skus(shop_id);
CREATE INDEX IF NOT EXISTS idx_skus_shop_mode ON skus(shop_id, mode);
CREATE INDEX IF NOT EXISTS idx_skus_store_mode ON skus(store_id, mode);
CREATE INDEX IF NOT EXISTS idx_skus_barcode ON skus(barcode);
CREATE INDEX IF NOT EXISTS idx_sku_batches_shop_id ON sku_batches(shop_id);
CREATE INDEX IF NOT EXISTS idx_sku_batches_sku_id ON sku_batches(sku_id);
CREATE INDEX IF NOT EXISTS idx_sku_batches_expiry ON sku_batches(expiry_date);
CREATE INDEX IF NOT EXISTS idx_khata_customers_shop_id ON khata_customers(shop_id);
CREATE INDEX IF NOT EXISTS idx_khata_customers_store ON khata_customers(store_id);
CREATE INDEX IF NOT EXISTS idx_receipts_shop_id ON receipts(shop_id);
CREATE INDEX IF NOT EXISTS idx_receipts_shop_created_id ON receipts(shop_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_store ON receipts(store_id);
CREATE INDEX IF NOT EXISTS idx_receipts_store_created_id ON receipts(store_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_client_receipt_id ON receipts(store_id, client_receipt_id) WHERE client_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_id ON ledger_events(shop_id);
CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_seq ON ledger_events(shop_id, seq_id);
CREATE INDEX IF NOT EXISTS idx_ledger_events_store ON ledger_events(store_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_id ON sync_outbox(shop_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_status ON sync_outbox(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_next_attempt ON sync_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_ledger_anchor_shop_id ON ledger_anchor(shop_id);
CREATE INDEX IF NOT EXISTS idx_ledger_anchor_store ON ledger_anchor(store_id);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_phone ON auth_attempts(phone);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_ip ON auth_attempts(ip);
CREATE INDEX IF NOT EXISTS idx_otp_rate_phone ON otp_rate_limits(phone);
CREATE INDEX IF NOT EXISTS idx_otp_rate_ip ON otp_rate_limits(ip);

-- Immutability triggers on ledger_events (Tamper-Proof Ledger)
CREATE TRIGGER IF NOT EXISTS prevent_ledger_events_update
BEFORE UPDATE ON ledger_events
BEGIN
    SELECT RAISE(ABORT, 'ledger_events is append-only: UPDATE operations are strictly prohibited');
END;

CREATE TRIGGER IF NOT EXISTS prevent_ledger_events_delete
BEFORE DELETE ON ledger_events
BEGIN
    SELECT RAISE(ABORT, 'ledger_events is append-only: DELETE operations are strictly prohibited');
END;

-- 11. bill_templates (Per-Shop Distributor Template Memory)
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

CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);
