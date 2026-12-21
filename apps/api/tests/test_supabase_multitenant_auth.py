"""
VyaparVoice v2.0 - Supabase Google Auth, Onboarding, PBKDF2 PIN,
Multi-Tenant `shop_id` Isolation, and PostgreSQL Pool Config Test Suite.
"""

import sqlite3
import time
from typing import Optional

import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection
from apps.api.app.core.db import (
    build_pool_config,
    init_db_sync,
    normalize_database_url,
    translate_placeholders,
)
from apps.api.app.main import app
from apps.api.app.services.bill_template_store import get_template, upsert_template


TEST_SUPABASE_JWT_SECRET = "test-supabase-hs256-secret-key-at-least-32-bytes!"


def make_supabase_hs256_token(
    sub: str,
    email: str,
    full_name: str = "Test Merchant",
    avatar_url: str = "https://example.com/avatar.png",
    secret: str = TEST_SUPABASE_JWT_SECRET,
    aud: str = "authenticated",
    exp_offset_sec: int = 3600,
) -> str:
    now = int(time.time())
    payload = {
        "sub": sub,
        "email": email,
        "aud": aud,
        "role": "authenticated",
        "iat": now,
        "exp": now + exp_offset_sec,
        "user_metadata": {
            "full_name": full_name,
            "avatar_url": avatar_url,
        },
    }
    return jwt.encode(payload, secret, algorithm="HS256")


@pytest.fixture
def isolated_multitenant_db(tmp_path):
    """Isolated temp SQLite DB with Supabase HS256 auth configured and clean teardown."""
    db_file = str(tmp_path / "test_supabase_multitenant.db")

    orig_db_path = settings.SQLITE_DB_PATH
    orig_database_url = settings.DATABASE_URL
    orig_supabase_url = settings.SUPABASE_URL
    orig_supabase_secret = settings.SUPABASE_JWT_SECRET
    orig_supabase_anon = settings.SUPABASE_ANON_KEY

    settings.SQLITE_DB_PATH = db_file
    settings.DATABASE_URL = ""
    settings.SUPABASE_URL = ""
    settings.SUPABASE_JWT_SECRET = TEST_SUPABASE_JWT_SECRET
    settings.SUPABASE_ANON_KEY = ""

    init_db_sync()

    yield db_file

    settings.SQLITE_DB_PATH = orig_db_path
    settings.DATABASE_URL = orig_database_url
    settings.SUPABASE_URL = orig_supabase_url
    settings.SUPABASE_JWT_SECRET = orig_supabase_secret
    settings.SUPABASE_ANON_KEY = orig_supabase_anon


# ==============================================================================
# 1. SUPABASE HS256 JWT VERIFICATION & SHOP AUTO-PROVISIONING
# ==============================================================================

@pytest.mark.asyncio
async def test_supabase_hs256_auth_me_autoprovisions_and_rejects_bad_tokens(isolated_multitenant_db):
    valid_token = make_supabase_hs256_token(
        sub="auth-user-alice-001",
        email="alice@vyapar.test",
        full_name="Alice Kirana",
        avatar_url="https://example.com/alice.png",
    )
    expired_token = make_supabase_hs256_token(
        sub="auth-user-expired",
        email="expired@vyapar.test",
        exp_offset_sec=-120,
    )
    bad_sig_token = make_supabase_hs256_token(
        sub="auth-user-badsig",
        email="badsig@vyapar.test",
        secret="completely-wrong-signing-secret-32-bytes-long!",
    )
    wrong_aud_token = make_supabase_hs256_token(
        sub="auth-user-wrongaud",
        email="wrongaud@vyapar.test",
        aud="anon",
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Missing token -> 401
        res_missing = await client.get("/api/v1/auth/me")
        assert res_missing.status_code == 401

        # Expired token -> 401
        res_exp = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {expired_token}"},
        )
        assert res_exp.status_code == 401

        # Invalid signature -> 401
        res_sig = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {bad_sig_token}"},
        )
        assert res_sig.status_code == 401

        # Wrong audience -> 401
        res_aud = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {wrong_aud_token}"},
        )
        assert res_aud.status_code == 401

        # Valid token auto-provisions shop with onboarding_completed=False
        res_me = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_me.status_code == 200, res_me.text
        profile = res_me.json()
        assert profile["id"]
        assert profile["email"] == "alice@vyapar.test"
        assert profile["full_name"] == "Alice Kirana"
        assert profile["avatar_url"] == "https://example.com/alice.png"
        assert profile["onboarding_completed"] is False
        assert profile["has_pin"] is False
        assert profile["store_mode"] == "kirana"

        # Calling /auth/me again returns the exact same shop id (idempotent)
        res_me_2 = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_me_2.status_code == 200
        assert res_me_2.json()["id"] == profile["id"]

        # Real shopkeeper accounts start with an empty catalog by default
        res_cat = await client.get(
            "/api/v1/catalog/skus",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_cat.status_code == 200
        assert res_cat.json()["items"] == []


# ==============================================================================
# 2. ONBOARDING, PBKDF2 PIN HASHING & SAMPLE CATALOG SEEDING
# ==============================================================================

@pytest.mark.asyncio
async def test_onboarding_persists_profile_pbkdf2_pin_and_optional_catalog_seed(isolated_multitenant_db):
    token_clean = make_supabase_hs256_token(sub="auth-onboard-clean", email="clean@vyapar.test")
    token_seeded = make_supabase_hs256_token(sub="auth-onboard-seeded", email="seeded@vyapar.test")
    raw_pin = "7391"

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Shop A: seed_sample_catalog=False leaves catalog empty
        res_a = await client.post(
            "/api/v1/auth/onboarding",
            headers={"Authorization": f"Bearer {token_clean}"},
            json={
                "shop_name": "Clean Kirana Mart",
                "store_mode": "medical",
                "shop_phone": "9829011223",
                "shop_pin": raw_pin,
                "seed_sample_catalog": False,
            },
        )
        assert res_a.status_code == 200, res_a.text
        shop_a = res_a.json()
        assert shop_a["shop_name"] == "Clean Kirana Mart"
        assert shop_a["store_mode"] == "medical"
        assert shop_a["shop_phone"] == "9829011223"
        assert shop_a["onboarding_completed"] is True
        assert shop_a["has_pin"] is True

        # Verify raw PIN is NOT stored in DB and uses PBKDF2
        conn = sqlite3.connect(isolated_multitenant_db)
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT pin_hash, onboarding_completed FROM shops WHERE id = ?", (shop_a["id"],)).fetchone()
        conn.close()
        assert row is not None
        assert row["onboarding_completed"] == 1
        assert row["pin_hash"] is not None
        assert raw_pin not in row["pin_hash"]
        assert "pbkdf2" in row["pin_hash"].lower()

        # Verify PIN endpoint: correct PIN -> 200, wrong PIN -> 401
        res_pin_ok = await client.post(
            "/api/v1/auth/pin/verify",
            headers={"Authorization": f"Bearer {token_clean}"},
            json={"pin": raw_pin},
        )
        assert res_pin_ok.status_code == 200
        assert res_pin_ok.json()["verified"] is True
        assert res_pin_ok.json()["shop_id"] == shop_a["id"]

        res_pin_bad = await client.post(
            "/api/v1/auth/pin/verify",
            headers={"Authorization": f"Bearer {token_clean}"},
            json={"pin": "0000"},
        )
        assert res_pin_bad.status_code == 401

        # Clean shop catalog remains empty
        cat_a = await client.get(
            "/api/v1/catalog/skus",
            headers={"Authorization": f"Bearer {token_clean}"},
        )
        assert cat_a.status_code == 200
        assert cat_a.json()["items"] == []

        # Shop B: seed_sample_catalog=True seeds ONLY Shop B
        res_b = await client.post(
            "/api/v1/auth/onboarding",
            headers={"Authorization": f"Bearer {token_seeded}"},
            json={
                "shop_name": "Seeded Demo Shop B",
                "store_mode": "kirana",
                "shop_phone": "9829044556",
                "seed_sample_catalog": True,
            },
        )
        assert res_b.status_code == 200, res_b.text
        shop_b = res_b.json()
        assert shop_b["onboarding_completed"] is True

        cat_b = await client.get(
            "/api/v1/catalog/skus",
            headers={"Authorization": f"Bearer {token_seeded}"},
        )
        assert cat_b.status_code == 200
        assert len(cat_b.json()["items"]) > 0

        # Shop A STILL has ZERO SKUs (no bleed from Shop B seeding)
        cat_a_after = await client.get(
            "/api/v1/catalog/skus",
            headers={"Authorization": f"Bearer {token_clean}"},
        )
        assert cat_a_after.status_code == 200
        assert cat_a_after.json()["items"] == []


# ==============================================================================
# 3. STRICT MULTI-TENANT ISOLATION & PER-SHOP SHA-256 HASH CHAINS
# ==============================================================================

@pytest.mark.asyncio
async def test_strict_multitenant_isolation_and_independent_ledger_chains(isolated_multitenant_db):
    token_a = make_supabase_hs256_token(sub="auth-iso-a", email="shopa@vyapar.test", full_name="Shop A Owner")
    token_b = make_supabase_hs256_token(sub="auth-iso-b", email="shopb@vyapar.test", full_name="Shop B Owner")
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Onboard both shops cleanly without sample catalog
        onb_a = await client.post(
            "/api/v1/auth/onboarding",
            headers=headers_a,
            json={"shop_name": "Alpha Stores", "store_mode": "kirana", "seed_sample_catalog": False},
        )
        onb_b = await client.post(
            "/api/v1/auth/onboarding",
            headers=headers_b,
            json={"shop_name": "Beta Stores", "store_mode": "kirana", "seed_sample_catalog": False},
        )
        assert onb_a.status_code == 200 and onb_b.status_code == 200
        shop_a_id = onb_a.json()["id"]
        shop_b_id = onb_b.json()["id"]
        assert shop_a_id != shop_b_id

        # Shop A adds an SKU and batch directly scoped to shop_a_id
        conn = sqlite3.connect(isolated_multitenant_db)
        conn.execute(
            """
            INSERT INTO skus (
                id, shop_id, store_id, mode, name, base_unit, pack_unit, pack_size,
                mrp_paise, price_basis_qty, cost_paise, gst_rate_bps, stock_base_qty, reorder_level
            ) VALUES (?, ?, ?, 'kirana', 'Alpha Exclusive Masala', 'pkt', 'pkt', 1.0, 5000, 1, 4000, 500, 20.0, 5.0)
            """,
            (f"{shop_a_id}-SKU-1", shop_a_id, shop_a_id),
        )
        conn.execute(
            """
            INSERT INTO sku_batches (id, shop_id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, returned_flag)
            VALUES (?, ?, ?, 'ALPHA-B1', '2027-06-30', 20.0, 5000, 0)
            """,
            (f"{shop_a_id}-BAT-1", shop_a_id, f"{shop_a_id}-SKU-1"),
        )
        conn.commit()
        conn.close()

        # Shop A creates a customer and records a ledger transaction
        cust_a_res = await client.post(
            "/api/v1/khata/customers",
            headers=headers_a,
            json={"name": "Alpha Customer", "phone": "9811111111", "balance_paise": 10000},
        )
        assert cust_a_res.status_code == 200
        cust_a_id = cust_a_res.json()["customer_id"]

        tx_a_res = await client.post(
            f"/api/v1/khata/customers/{cust_a_id}/transaction",
            headers=headers_a,
            json={"amount_paise": 5000, "tx_type": "udhaar", "note": "Alpha credit"},
        )
        assert tx_a_res.status_code == 200
        assert tx_a_res.json()["new_balance_paise"] == 15000

        # Shop A commits a checkout ledger event
        chk_a = await client.post(
            "/api/v1/checkout/commit",
            headers=headers_a,
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "customer_name": "Alpha Walkin",
                "items": [{"sku_id": f"{shop_a_id}-SKU-1", "qty": 2, "unit": "pkt"}],
            },
        )
        assert chk_a.status_code == 200, chk_a.text
        receipt_a_id = chk_a.json()["receipt_id"]

        # Shop B creates its own independent customer & ledger event
        cust_b_res = await client.post(
            "/api/v1/khata/customers",
            headers=headers_b,
            json={"name": "Beta Customer", "phone": "9822222222", "balance_paise": 2000},
        )
        assert cust_b_res.status_code == 200
        cust_b_id = cust_b_res.json()["customer_id"]

        tx_b_res = await client.post(
            f"/api/v1/khata/customers/{cust_b_id}/transaction",
            headers=headers_b,
            json={"amount_paise": 1000, "tx_type": "jama", "note": "Beta payment"},
        )
        assert tx_b_res.status_code == 200
        assert tx_b_res.json()["new_balance_paise"] == 1000

        # Verify Shop B sees ZERO SKUs, ZERO Shop A receipts, ZERO Shop A customers, and ONLY its own ledger event
        cat_a = await client.get("/api/v1/catalog/skus", headers=headers_a)
        cat_b = await client.get("/api/v1/catalog/skus", headers=headers_b)
        assert len(cat_a.json()["items"]) == 1
        assert cat_a.json()["items"][0]["name"] == "Alpha Exclusive Masala"
        assert cat_b.json()["items"] == []

        radar_b = await client.get("/api/v1/radar/alerts?mode=all&window_days=30", headers=headers_b)
        assert radar_b.status_code == 200
        assert radar_b.json()["expiry_alerts"] == []
        assert radar_b.json()["low_stock_alerts"] == []

        khata_b = await client.get("/api/v1/khata/customers", headers=headers_b)
        assert [c["name"] for c in khata_b.json()["customers"]] == ["Beta Customer"]

        receipts_b = await client.get("/api/v1/receipts", headers=headers_b)
        assert receipts_b.json()["receipts"] == []

        cross_rec = await client.get(f"/api/v1/receipts/{receipt_a_id}", headers=headers_b)
        assert cross_rec.status_code == 404

        # Verify independent SHA-256 hash chains via GET /api/v1/ledger/verify
        verify_a = await client.get("/api/v1/ledger/verify", headers=headers_a)
        verify_b = await client.get("/api/v1/ledger/verify", headers=headers_b)
        assert verify_a.status_code == 200 and verify_b.status_code == 200
        data_a = verify_a.json()
        data_b = verify_b.json()
        assert data_a["chain_valid"] is True
        assert data_b["chain_valid"] is True
        assert data_a["checked_count"] == 2  # customer tx + checkout
        assert data_b["checked_count"] == 1  # only Shop B's customer tx
        assert not ({e["event_id"] for e in data_a["events"]} & {e["event_id"] for e in data_b["events"]})

        # Tamper Shop A's ledger event and confirm Shop A fails while Shop B stays valid
        conn = sqlite3.connect(isolated_multitenant_db)
        conn.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
        conn.execute(
            "UPDATE ledger_events SET payload_json = ? WHERE shop_id = ?",
            ('{"tampered": true}', shop_a_id),
        )
        conn.commit()
        conn.close()

        verify_a_tampered = await client.get("/api/v1/ledger/verify", headers=headers_a)
        verify_b_clean = await client.get("/api/v1/ledger/verify", headers=headers_b)
        assert verify_a_tampered.json()["chain_valid"] is False
        assert verify_b_clean.json()["chain_valid"] is True


# ==============================================================================
# 4. BILL TEMPLATE ISOLATION
# ==============================================================================

@pytest.mark.asyncio
async def test_bill_template_isolation_per_shop(isolated_multitenant_db):
    conn = await get_db_connection(isolated_multitenant_db)
    try:
        await upsert_template(
            conn,
            distributor_name="Mahalaxmi Distributors",
            mode="kirana",
            tax_mode="inclusive",
            has_pack_col=True,
            column_schema=["item", "qty", "pack", "rate"],
            shop_id="shop-tmpl-a",
        )
        await upsert_template(
            conn,
            distributor_name="Mahalaxmi Distributors",
            mode="medical",
            tax_mode="exclusive",
            has_pack_col=False,
            column_schema=["item", "batch", "expiry", "qty"],
            shop_id="shop-tmpl-b",
        )

        tmpl_a = await get_template(conn, "Mahalaxmi Distributors", shop_id="shop-tmpl-a")
        tmpl_b = await get_template(conn, "Mahalaxmi Distributors", shop_id="shop-tmpl-b")
        tmpl_c = await get_template(conn, "Mahalaxmi Distributors", shop_id="shop-tmpl-c")

        assert tmpl_a is not None and tmpl_a["tax_mode"] == "inclusive" and tmpl_a["has_pack_col"] is True
        assert tmpl_b is not None and tmpl_b["tax_mode"] == "exclusive" and tmpl_b["has_pack_col"] is False
        assert tmpl_c is None
    finally:
        await conn.close()


# ==============================================================================
# 5. POSTGRES POOL CONFIG HELPER & PLACEHOLDER TRANSLATION
# ==============================================================================

def test_postgres_pool_config_and_url_normalization():
    raw_url = "postgres://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
    normalized = normalize_database_url(raw_url)
    assert normalized.startswith("postgresql://")
    assert normalized == "postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"

    cfg = build_pool_config(raw_url)
    assert cfg["conninfo"] == normalized
    assert cfg["min_size"] == 1
    assert cfg["max_size"] == 5
    assert cfg["autocommit"] is False
    assert cfg["prepare_threshold"] is None

    # Safe `?` -> `%s` translation outside string literals
    sql = "SELECT * FROM skus WHERE shop_id = ? AND name = 'why?' AND mode = ?"
    assert translate_placeholders(sql) == "SELECT * FROM skus WHERE shop_id = %s AND name = 'why?' AND mode = %s"


# ==============================================================================
# 6. /health REPORTS db_backend AND supabase_auth_configured
# ==============================================================================

@pytest.mark.asyncio
async def test_health_reports_db_backend_and_supabase_auth_configured(isolated_multitenant_db):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # With SUPABASE_JWT_SECRET set by fixture
        res_on = await client.get("/health")
        assert res_on.status_code == 200
        body_on = res_on.json()
        assert body_on["db_backend"] == "sqlite"
        assert body_on["supabase_auth_configured"] is True

        # With Supabase auth env vars cleared
        orig_secret = settings.SUPABASE_JWT_SECRET
        orig_url = settings.SUPABASE_URL
        try:
            settings.SUPABASE_JWT_SECRET = ""
            settings.SUPABASE_URL = ""
            res_off = await client.get("/health")
            assert res_off.status_code == 200
            body_off = res_off.json()
            assert body_off["db_backend"] == "sqlite"
            assert body_off["supabase_auth_configured"] is False
        finally:
            settings.SUPABASE_JWT_SECRET = orig_secret
            settings.SUPABASE_URL = orig_url
