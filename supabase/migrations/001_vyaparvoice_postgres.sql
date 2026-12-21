-- supabase/migrations/001_vyaparvoice_postgres.sql
-- VyaparVoice v2.0 Multi-Tenant PostgreSQL Schema for Supabase
-- Compatible with Supavisor Transaction Pooler (port 6543).
-- Integer paise stored as BIGINT (zero float money math).
-- All tenant tables carry shop_id referencing shops(id).
-- RLS enabled on every table to lock down anonymous PostgREST access.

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
    onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed default demo-shop idempotently (anchored to demo reference date)
INSERT INTO shops (
    id, owner_auth_id, email, full_name, shop_name, store_mode, onboarding_completed, created_at, updated_at
) VALUES (
    'demo-shop', 'demo-shop-owner', 'demo@vyaparvoice.local', 'Demo Owner', 'Demo Store', 'kirana', TRUE, '2026-11-23T08:00:00Z', '2026-11-23T08:00:00Z'
)
ON CONFLICT (id) DO NOTHING;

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
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO stores (id, shop_name, city, active_mode, created_at)
VALUES ('demo-shop', 'Demo Store', 'Jaipur', 'kirana', '2026-11-23T08:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- 2. otp_challenges
CREATE TABLE IF NOT EXISTS otp_challenges (
    phone TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    salt TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    verified INTEGER DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. skus
CREATE TABLE IF NOT EXISTS skus (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES stores(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    name TEXT NOT NULL,
    hinglish_aliases_json TEXT DEFAULT '[]',
    salt_name TEXT,
    schedule_class TEXT DEFAULT 'NONE',
    base_unit TEXT NOT NULL,
    pack_unit TEXT NOT NULL,
    pack_size DOUBLE PRECISION DEFAULT 1.0,
    -- mrp_paise is the price for price_basis_qty base units (e.g., 29600 paise per 1000 g)
    mrp_paise BIGINT NOT NULL,
    price_basis_qty BIGINT NOT NULL DEFAULT 1,
    cost_paise BIGINT NOT NULL,
    gst_rate_bps INTEGER DEFAULT 0,
    hsn_code TEXT,
    warranty_months INTEGER DEFAULT 0,
    barcode TEXT,
    reorder_level DOUBLE PRECISION DEFAULT 0.0,
    velocity_score INTEGER DEFAULT 0,
    stock_base_qty DOUBLE PRECISION DEFAULT 0.0,
    strength TEXT,
    dosage_form TEXT,
    is_perishable INTEGER NOT NULL DEFAULT 0
);

-- 4. sku_batches
CREATE TABLE IF NOT EXISTS sku_batches (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    batch_no TEXT NOT NULL,
    expiry_date TEXT,
    qty_base DOUBLE PRECISION NOT NULL,
    mrp_paise BIGINT NOT NULL,
    distributor_name TEXT,
    returned_flag INTEGER DEFAULT 0,
    returned_qty DOUBLE PRECISION NOT NULL DEFAULT 0.0
);

-- 5. khata_customers
CREATE TABLE IF NOT EXISTS khata_customers (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES stores(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT,
    balance_paise BIGINT NOT NULL DEFAULT 0,
    last_tx_at TIMESTAMPTZ
);

-- 6. receipts
CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES stores(id) ON DELETE CASCADE,
    client_receipt_id TEXT,
    mode TEXT NOT NULL,
    customer_id TEXT,
    customer_name TEXT,
    payment_mode TEXT NOT NULL,
    track TEXT NOT NULL,
    items_json TEXT NOT NULL,
    subtotal_paise BIGINT NOT NULL,
    gst_paise BIGINT NOT NULL,
    total_paise BIGINT NOT NULL,
    prev_due_paise BIGINT DEFAULT 0,
    new_due_paise BIGINT DEFAULT 0,
    ledger_event_id TEXT,
    event_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. ledger_events (Append-Only Hash-Chained Ledger)
CREATE TABLE IF NOT EXISTS ledger_events (
    seq_id BIGSERIAL PRIMARY KEY,
    event_id TEXT UNIQUE NOT NULL,
    event_type TEXT NOT NULL,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES stores(id) ON DELETE CASCADE,
    payload_json TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    event_hash TEXT NOT NULL,
    hash_version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7b. ledger_anchor (Tamper-proof per-shop/store head anchor)
CREATE TABLE IF NOT EXISTS ledger_anchor (
    store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    last_seq_id BIGINT NOT NULL,
    last_hash TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. sync_outbox
CREATE TABLE IF NOT EXISTS sync_outbox (
    id BIGSERIAL PRIMARY KEY,
    event_id TEXT,
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'synced', 'failed')),
    attempts INTEGER DEFAULT 0,
    next_attempt_at TIMESTAMPTZ,
    claimed_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. auth_attempts
CREATE TABLE IF NOT EXISTS auth_attempts (
    phone TEXT PRIMARY KEY,
    ip TEXT,
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until DOUBLE PRECISION,
    last_attempt DOUBLE PRECISION NOT NULL
);

-- 10. otp_rate_limits
CREATE TABLE IF NOT EXISTS otp_rate_limits (
    id BIGSERIAL PRIMARY KEY,
    phone TEXT NOT NULL,
    ip TEXT,
    requested_at DOUBLE PRECISION NOT NULL
);

-- 11. bill_templates (Per-Shop Distributor Template Memory)
CREATE TABLE IF NOT EXISTS bill_templates (
    shop_id TEXT NOT NULL DEFAULT 'demo-shop' REFERENCES shops(id) ON DELETE CASCADE,
    distributor_key TEXT NOT NULL,
    mode TEXT NOT NULL,
    tax_mode TEXT NOT NULL,
    has_pack_col INTEGER DEFAULT 0,
    column_schema_json TEXT NOT NULL,
    column_anchors_json TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (shop_id, distributor_key)
);

-- Indexes for multi-tenant isolation & lookup performance
CREATE INDEX IF NOT EXISTS idx_shops_owner_auth ON shops(owner_auth_id);
CREATE INDEX IF NOT EXISTS idx_skus_shop_id ON skus(shop_id);
CREATE INDEX IF NOT EXISTS idx_skus_shop_mode ON skus(shop_id, mode);
CREATE INDEX IF NOT EXISTS idx_skus_store_mode ON skus(store_id, mode);
CREATE INDEX IF NOT EXISTS idx_skus_barcode ON skus(shop_id, barcode);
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_shop_client_receipt_id ON receipts(shop_id, client_receipt_id) WHERE client_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_id ON ledger_events(shop_id);
CREATE INDEX IF NOT EXISTS idx_ledger_events_shop_seq ON ledger_events(shop_id, seq_id);
CREATE INDEX IF NOT EXISTS idx_ledger_events_store ON ledger_events(store_id);
CREATE INDEX IF NOT EXISTS idx_ledger_anchor_shop_id ON ledger_anchor(shop_id);
CREATE INDEX IF NOT EXISTS idx_ledger_anchor_store ON ledger_anchor(store_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_id ON sync_outbox(shop_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_shop_status ON sync_outbox(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_next_attempt ON sync_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_phone ON auth_attempts(phone);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_ip ON auth_attempts(ip);
CREATE INDEX IF NOT EXISTS idx_otp_rate_phone ON otp_rate_limits(phone);
CREATE INDEX IF NOT EXISTS idx_otp_rate_ip ON otp_rate_limits(ip);
CREATE INDEX IF NOT EXISTS idx_bill_templates_shop_id ON bill_templates(shop_id);

-- Immutability trigger on ledger_events (Append-only hash-chained ledger)
CREATE OR REPLACE FUNCTION prevent_ledger_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ledger_events is append-only: % operations are strictly prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_ledger_events_update ON ledger_events;
CREATE TRIGGER prevent_ledger_events_update
BEFORE UPDATE ON ledger_events
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_events_mutation();

DROP TRIGGER IF EXISTS prevent_ledger_events_delete ON ledger_events;
CREATE TRIGGER prevent_ledger_events_delete
BEFORE DELETE ON ledger_events
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_events_mutation();

-- =============================================================================
-- Row Level Security (RLS)
-- Enable RLS on EVERY table so anonymous PostgREST access is locked down.
-- The FastAPI backend connects using the privileged Postgres / service role
-- (which bypasses RLS). Explicit authenticated policies scope Supabase client
-- access strictly to the owner's shop if ever queried directly.
-- =============================================================================
ALTER TABLE shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE sku_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE khata_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_anchor ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_templates ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke anonymous PostgREST privileges when running on Supabase
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE
            shops, stores, otp_challenges, skus, sku_batches,
            khata_customers, receipts, ledger_events, ledger_anchor,
            sync_outbox, auth_attempts, otp_rate_limits, bill_templates
        FROM anon;
    END IF;
END $$;

-- Safe tenant-scoped policies for Supabase `authenticated` role (when auth.uid() exists)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND EXISTS (
           SELECT 1
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'auth' AND p.proname = 'uid'
       )
    THEN
        DROP POLICY IF EXISTS shops_owner_all ON shops;
        CREATE POLICY shops_owner_all ON shops
            FOR ALL TO authenticated
            USING (owner_auth_id = auth.uid()::text)
            WITH CHECK (owner_auth_id = auth.uid()::text);

        DROP POLICY IF EXISTS skus_shop_isolation ON skus;
        CREATE POLICY skus_shop_isolation ON skus
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS sku_batches_shop_isolation ON sku_batches;
        CREATE POLICY sku_batches_shop_isolation ON sku_batches
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS khata_customers_shop_isolation ON khata_customers;
        CREATE POLICY khata_customers_shop_isolation ON khata_customers
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS receipts_shop_isolation ON receipts;
        CREATE POLICY receipts_shop_isolation ON receipts
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS ledger_events_shop_read ON ledger_events;
        CREATE POLICY ledger_events_shop_read ON ledger_events
            FOR SELECT TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS ledger_anchor_shop_read ON ledger_anchor;
        CREATE POLICY ledger_anchor_shop_read ON ledger_anchor
            FOR SELECT TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS sync_outbox_shop_isolation ON sync_outbox;
        CREATE POLICY sync_outbox_shop_isolation ON sync_outbox
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));

        DROP POLICY IF EXISTS bill_templates_shop_isolation ON bill_templates;
        CREATE POLICY bill_templates_shop_isolation ON bill_templates
            FOR ALL TO authenticated
            USING (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text))
            WITH CHECK (shop_id IN (SELECT id FROM shops WHERE owner_auth_id = auth.uid()::text));
    END IF;
END $$;

-- Explicit deny-all policy for anon on shops (defense in depth on top of REVOKE)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        DROP POLICY IF EXISTS shops_deny_anon ON shops;
        CREATE POLICY shops_deny_anon ON shops FOR ALL TO anon USING (false) WITH CHECK (false);
    END IF;
END $$;
