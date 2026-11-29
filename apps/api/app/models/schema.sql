-- apps/api/app/models/schema.sql
-- VyaparVoice v2.0 SQLite Database Schema matching CONTRACTS.db

-- 1. stores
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
    created_at TEXT NOT NULL
);

-- 2. otp_challenges
CREATE TABLE IF NOT EXISTS otp_challenges (
    phone TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    channel TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    verified INTEGER DEFAULT 0
);

-- 3. skus
CREATE TABLE IF NOT EXISTS skus (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    name TEXT NOT NULL,
    hinglish_aliases_json TEXT DEFAULT '[]',
    salt_name TEXT,
    schedule_class TEXT DEFAULT 'NONE',
    base_unit TEXT NOT NULL,
    pack_unit TEXT NOT NULL,
    pack_size REAL DEFAULT 1.0,
    mrp_paise INTEGER NOT NULL,
    cost_paise INTEGER NOT NULL,
    gst_rate_bps INTEGER DEFAULT 0,
    warranty_months INTEGER DEFAULT 0,
    barcode TEXT,
    reorder_level REAL DEFAULT 0.0,
    velocity_score INTEGER DEFAULT 0,
    stock_base_qty REAL DEFAULT 0.0,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 4. sku_batches
CREATE TABLE IF NOT EXISTS sku_batches (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL,
    batch_no TEXT NOT NULL,
    expiry_date TEXT NOT NULL,
    qty_base REAL NOT NULL,
    mrp_paise INTEGER NOT NULL,
    distributor_name TEXT,
    returned_flag INTEGER DEFAULT 0,
    FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE
);

-- 5. khata_customers
CREATE TABLE IF NOT EXISTS khata_customers (
    id TEXT PRIMARY KEY,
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
    store_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    customer_id TEXT,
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
    store_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    event_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 8. sync_outbox
CREATE TABLE IF NOT EXISTS sync_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT,
    status TEXT DEFAULT 'pending',
    attempts INTEGER DEFAULT 0,
    last_error TEXT,
    updated_at TEXT
);

-- Indexes for performance & lookups
CREATE INDEX IF NOT EXISTS idx_skus_store_mode ON skus(store_id, mode);
CREATE INDEX IF NOT EXISTS idx_skus_barcode ON skus(barcode);
CREATE INDEX IF NOT EXISTS idx_sku_batches_sku_id ON sku_batches(sku_id);
CREATE INDEX IF NOT EXISTS idx_sku_batches_expiry ON sku_batches(expiry_date);
CREATE INDEX IF NOT EXISTS idx_khata_customers_store ON khata_customers(store_id);
CREATE INDEX IF NOT EXISTS idx_receipts_store ON receipts(store_id);
CREATE INDEX IF NOT EXISTS idx_ledger_events_store ON ledger_events(store_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status);
