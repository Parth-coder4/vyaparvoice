"""
Tests for Feature 1 (GET /api/v1/receipts bill history) and Feature 2 (customer_name migration & checkout persistence).
"""

import sqlite3
import time
from typing import Any, Dict, Optional

import aiosqlite
import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection
from apps.api.app.core.migrations import apply_migrations, apply_migrations_sync
from apps.api.app.main import app
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.auth_service import get_secret_key, hash_pin_code
from apps.api.app.services.ledger_service import CheckoutCommitRequest, CheckoutItemRequest, LedgerService


@pytest.fixture
def clean_db(tmp_path):
    db_file = str(tmp_path / "test_bills_customer_name.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


def make_jwt(
    store_id: str = "STORE-001",
    phone: str = "9829012345",
    device_key: str = "EDL-POS-JAIPUR-04",
    token_version: int = 1,
) -> str:
    now = int(time.time())
    payload: Dict[str, Any] = {
        "sub": store_id,
        "store_id": store_id,
        "phone": phone,
        "device_key": device_key,
        "token_version": token_version,
        "iat": now,
        "exp": now + 3600,
    }
    return jwt.encode(payload, get_secret_key(), algorithm="HS256")


def test_migration_adds_customer_name_to_legacy_receipts_table(tmp_path):
    """ALTER TABLE migration adds nullable customer_name column without losing legacy rows."""
    db_path = str(tmp_path / "legacy_receipts.db")
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE stores (
                id TEXT PRIMARY KEY,
                shop_name TEXT NOT NULL,
                city TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE ledger_events (
                seq_id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT UNIQUE NOT NULL,
                event_type TEXT NOT NULL,
                store_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                prev_hash TEXT NOT NULL,
                event_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE sync_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT,
                status TEXT DEFAULT 'pending',
                attempts INTEGER DEFAULT 0,
                updated_at TEXT
            );
            CREATE TABLE receipts (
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
                created_at TEXT NOT NULL
            );
            INSERT INTO stores (id, shop_name, city, created_at)
            VALUES ('STORE-LEGACY', 'Legacy Shop', 'Jaipur', '2026-11-01T00:00:00Z');
            INSERT INTO receipts (
                id, store_id, mode, customer_id, payment_mode, track,
                items_json, subtotal_paise, gst_paise, total_paise, created_at
            ) VALUES (
                'REC-LEGACY-1', 'STORE-LEGACY', 'kirana', NULL, 'cash', 'gst_pakka',
                '[]', 2000, 100, 2000, '2026-11-01T10:00:00Z'
            );
            """
        )
        conn.commit()

        cols_before = {row[1] for row in conn.execute("PRAGMA table_info(receipts);").fetchall()}
        assert "customer_name" not in cols_before

        apply_migrations_sync(conn)
        # Second run must remain idempotent
        apply_migrations_sync(conn)

        cols_after = {row[1] for row in conn.execute("PRAGMA table_info(receipts);").fetchall()}
        assert "customer_name" in cols_after
        assert "client_receipt_id" in cols_after

        row = conn.execute(
            "SELECT id, customer_name FROM receipts WHERE id = 'REC-LEGACY-1'"
        ).fetchone()
        assert row is not None
        assert row[0] == "REC-LEGACY-1"
        assert row[1] is None
    finally:
        conn.close()


@pytest.mark.asyncio
async def test_async_migration_adds_customer_name_column(tmp_path):
    """Async apply_migrations also adds nullable customer_name column idempotently."""
    db_path = str(tmp_path / "legacy_async.db")
    async with aiosqlite.connect(db_path) as conn:
        await conn.executescript(
            """
            CREATE TABLE ledger_events (
                seq_id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT UNIQUE NOT NULL,
                event_type TEXT NOT NULL,
                store_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                prev_hash TEXT NOT NULL,
                event_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE sync_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT,
                status TEXT DEFAULT 'pending',
                attempts INTEGER DEFAULT 0,
                updated_at TEXT
            );
            CREATE TABLE receipts (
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
                created_at TEXT NOT NULL
            );
            """
        )
        await conn.commit()
        await apply_migrations(conn)
        await apply_migrations(conn)
        cur = await conn.execute("PRAGMA table_info(receipts);")
        cols = {row[1] for row in await cur.fetchall()}
        assert "customer_name" in cols


@pytest.mark.asyncio
async def test_walkin_customer_name_persists_without_creating_khata_customer(clean_db):
    """Cash/UPI manual or random Indian customer names persist on receipt without touching khata_customers."""
    token = make_jwt()
    headers = {"Authorization": f"Bearer {token}"}

    # Record initial khata customer state
    conn = sqlite3.connect(clean_db)
    initial_khata = conn.execute(
        "SELECT id, balance_paise FROM khata_customers ORDER BY id"
    ).fetchall()
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Cash with random Indian name + CUST-XXXXXX
        res_cash = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "customer_name": "Aarav Sharma (CUST-4K9X2M)",
                "client_receipt_id": "cid-walkin-cash-1",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pkt"}],
            },
        )
        assert res_cash.status_code == 200
        cash_data = res_cash.json()
        assert cash_data["customer_name"] == "Aarav Sharma (CUST-4K9X2M)"
        assert cash_data["prev_due_paise"] == 0
        assert cash_data["new_due_paise"] == 0

        # 2. UPI with manual name
        res_upi = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "upi",
                "track": "estimate",
                "customer_name": "Priya Nair",
                "client_receipt_id": "cid-walkin-upi-1",
                "items": [{"sku_id": "SKU-KIR-005", "qty": 2, "unit": "pkt"}],
            },
        )
        assert res_upi.status_code == 200
        upi_data = res_upi.json()
        assert upi_data["customer_name"] == "Priya Nair"

        # 3. Idempotent replay returns same customer_name
        res_replay = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "customer_name": "Aarav Sharma (CUST-4K9X2M)",
                "client_receipt_id": "cid-walkin-cash-1",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pkt"}],
            },
        )
        assert res_replay.status_code == 200
        assert res_replay.json()["receipt_id"] == cash_data["receipt_id"]
        assert res_replay.json()["customer_name"] == "Aarav Sharma (CUST-4K9X2M)"

        # 4. GET /receipts/{id} returns customer_name
        get_cash = await client.get(
            f"/api/v1/receipts/{cash_data['receipt_id']}",
            headers=headers,
        )
        assert get_cash.status_code == 200
        assert get_cash.json()["customer_name"] == "Aarav Sharma (CUST-4K9X2M)"

        # 5. Ledger hash chain remains valid
        verify_res = await client.get("/api/v1/ledger/events", headers=headers)
        assert verify_res.status_code == 200
        assert verify_res.json()["chain_valid"] is True

    # Confirm khata_customers untouched
    conn = sqlite3.connect(clean_db)
    after_khata = conn.execute(
        "SELECT id, balance_paise FROM khata_customers ORDER BY id"
    ).fetchall()
    conn.close()
    assert after_khata == initial_khata


@pytest.mark.asyncio
async def test_udhaar_still_requires_khata_customer(clean_db):
    """Udhaar checkout still requires selecting a real Khata customer."""
    token = make_jwt()
    headers = {"Authorization": f"Bearer {token}"}

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Missing customer -> 422
        res_empty = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "track": "estimate",
                "customer_name": "   ",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pkt"}],
            },
        )
        assert res_empty.status_code == 422
        assert res_empty.json()["error"]["code"] == "CUSTOMER_REQUIRED"

        # Unknown walk-in name with create_customer=False -> 404
        res_unknown = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "track": "estimate",
                "customer_name": "Random Walkin (CUST-123456)",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pkt"}],
            },
        )
        assert res_unknown.status_code == 404
        assert res_unknown.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"

        # Real Khata customer -> 200 and updates balance
        res_ok = await client.post(
            "/api/v1/checkout/commit",
            headers=headers,
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "track": "estimate",
                "customer_id": "CUST-JPR-001",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pkt"}],
            },
        )
        assert res_ok.status_code == 200
        data = res_ok.json()
        assert data["customer_name"] == "Raju Sharma"
        assert data["prev_due_paise"] == 24600
        assert data["new_due_paise"] == 26600


@pytest.mark.asyncio
async def test_list_receipts_pagination_ordering_and_filters(clean_db):
    """GET /api/v1/receipts returns newest first, cursor-paginated, and filtered."""
    # Seed 5 deterministic receipts via LedgerService with explicit timestamps
    db = await get_db_connection(clean_db)
    try:
        svc = LedgerService(db)
        r1 = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="kirana",
                payment_mode="cash",
                track="gst_pakka",
                customer_name="Ananya Iyer (CUST-AA11BB)",
                client_receipt_id="cid-hist-1",
                items=[CheckoutItemRequest(sku_id="SKU-KIR-001", qty=1, unit="pkt")],
            ),
            store_id="STORE-001",
            created_at="2026-11-20T10:00:00Z",
        )
        r2 = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="medical",
                payment_mode="upi",
                track="gst_pakka",
                customer_name="Karthik Subramanian",
                client_receipt_id="cid-hist-2",
                items=[CheckoutItemRequest(sku_id="SKU-MED-002", qty=2, unit="tab")],
            ),
            store_id="STORE-001",
            created_at="2026-11-21T11:00:00Z",
        )
        r3 = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="kirana",
                payment_mode="udhaar",
                track="estimate",
                customer_id="CUST-JPR-001",
                client_receipt_id="cid-hist-3",
                items=[CheckoutItemRequest(sku_id="SKU-KIR-005", qty=3, unit="pkt")],
            ),
            store_id="STORE-001",
            created_at="2026-11-22T12:00:00Z",
        )
        r4 = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="electrical",
                payment_mode="cash",
                track="gst_pakka",
                customer_name=None,
                client_receipt_id="cid-hist-4",
                items=[CheckoutItemRequest(sku_id="SKU-ELE-004", qty=1, unit="pcs")],
            ),
            store_id="STORE-001",
            created_at="2026-11-23T09:00:00Z",
        )
        r5 = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="medical",
                payment_mode="cash",
                track="estimate",
                customer_name="Meena Kumari",
                client_receipt_id="cid-hist-5",
                items=[CheckoutItemRequest(sku_id="SKU-MED-008", qty=1, unit="tab")],
            ),
            store_id="STORE-001",
            created_at="2026-11-23T09:00:00Z",  # same timestamp as r4 to verify deterministic tie-break
        )
    finally:
        await db.close()

    token = make_jwt()
    headers = {"Authorization": f"Bearer {token}"}
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Page 1 (limit=2)
        p1 = await client.get("/api/v1/receipts?limit=2", headers=headers)
        assert p1.status_code == 200
        d1 = p1.json()
        assert len(d1["receipts"]) == 2
        assert d1["has_more"] is True
        assert d1["next_cursor"]

        # Verify required fields on summary item
        first = d1["receipts"][0]
        for field in ("id", "created_at", "customer_name", "payment_mode", "total_paise", "mode", "track"):
            assert field in first

        # Page 2 (limit=2)
        p2 = await client.get(
            f"/api/v1/receipts?limit=2&cursor={d1['next_cursor']}",
            headers=headers,
        )
        assert p2.status_code == 200
        d2 = p2.json()
        assert len(d2["receipts"]) == 2
        assert d2["has_more"] is True

        # Page 3 (remaining 1)
        p3 = await client.get(
            f"/api/v1/receipts?limit=2&cursor={d2['next_cursor']}",
            headers=headers,
        )
        assert p3.status_code == 200
        d3 = p3.json()
        assert len(d3["receipts"]) == 1
        assert d3["has_more"] is False
        assert d3["next_cursor"] is None

        all_ids = [r["id"] for r in d1["receipts"] + d2["receipts"] + d3["receipts"]]
        assert len(all_ids) == 5
        assert len(set(all_ids)) == 5
        # Oldest is r1 at end
        assert all_ids[-1] == r1.receipt_id
        # Tie-break between r4 and r5 is strictly descending by id
        top2_expected = sorted([r4.receipt_id, r5.receipt_id], reverse=True)
        assert all_ids[:2] == top2_expected

        # Filter by mode
        f_med = await client.get("/api/v1/receipts?mode=medical", headers=headers)
        assert f_med.status_code == 200
        assert {r["id"] for r in f_med.json()["receipts"]} == {r2.receipt_id, r5.receipt_id}

        # Filter by payment_mode
        f_udhaar = await client.get("/api/v1/receipts?payment_mode=udhaar", headers=headers)
        assert f_udhaar.status_code == 200
        assert [r["id"] for r in f_udhaar.json()["receipts"]] == [r3.receipt_id]
        assert f_udhaar.json()["receipts"][0]["customer_name"] == "Raju Sharma"

        # Filter by date range
        f_dates = await client.get(
            "/api/v1/receipts?date_from=2026-11-21&date_to=2026-11-22",
            headers=headers,
        )
        assert f_dates.status_code == 200
        assert [r["id"] for r in f_dates.json()["receipts"]] == [r3.receipt_id, r2.receipt_id]

        # Search by customer name
        f_name = await client.get("/api/v1/receipts?search=karthik", headers=headers)
        assert f_name.status_code == 200
        assert [r["id"] for r in f_name.json()["receipts"]] == [r2.receipt_id]

        # Search by receipt id
        f_id = await client.get(f"/api/v1/receipts?search={r4.receipt_id[:8]}", headers=headers)
        assert f_id.status_code == 200
        assert any(r["id"] == r4.receipt_id for r in f_id.json()["receipts"])

        # Invalid cursor -> 422
        bad_cur = await client.get("/api/v1/receipts?cursor=not-valid-base64!", headers=headers)
        assert bad_cur.status_code == 422


@pytest.mark.asyncio
async def test_list_receipts_store_scoping_and_invalid_token(clean_db):
    """Receipts list is strictly store-scoped and rejects invalid Bearer tokens."""
    # Create Store B with its own SKU and receipt
    conn = sqlite3.connect(clean_db)
    try:
        conn.execute(
            """
            INSERT INTO stores (id, shop_name, city, owner_phone, device_key, pin_hash, active_mode, token_version, created_at)
            VALUES ('STORE-002', 'Store Two', 'Delhi', '9811122233', 'DEV-02', ?, 'kirana', 1, '2026-11-23T08:00:00Z')
            """,
            (hash_pin_code("1234"),),
        )
        conn.execute(
            """
            INSERT INTO skus (
                id, store_id, mode, name, base_unit, pack_unit, pack_size,
                mrp_paise, price_basis_qty, cost_paise, gst_rate_bps, stock_base_qty
            ) VALUES ('SKU-B-1', 'STORE-002', 'kirana', 'Biscuit', 'pkt', 'pkt', 1.0, 1000, 1, 800, 0, 10.0)
            """
        )
        conn.commit()
    finally:
        conn.close()

    db = await get_db_connection(clean_db)
    try:
        svc = LedgerService(db)
        rec_a = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="kirana",
                payment_mode="cash",
                track="gst_pakka",
                customer_name="Store A Buyer",
                items=[CheckoutItemRequest(sku_id="SKU-KIR-001", qty=1, unit="pkt")],
            ),
            store_id="STORE-001",
        )
        rec_b = await svc.commit_checkout(
            CheckoutCommitRequest(
                mode="kirana",
                payment_mode="cash",
                track="gst_pakka",
                customer_name="Store B Buyer",
                items=[CheckoutItemRequest(sku_id="SKU-B-1", qty=1, unit="pkt")],
            ),
            store_id="STORE-002",
        )
    finally:
        await db.close()

    token_a = make_jwt("STORE-001", "9829012345", "EDL-POS-JAIPUR-04")
    token_b = make_jwt("STORE-002", "9811122233", "DEV-02")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res_a = await client.get("/api/v1/receipts", headers={"Authorization": f"Bearer {token_a}"})
        assert res_a.status_code == 200
        ids_a = [r["id"] for r in res_a.json()["receipts"]]
        assert rec_a.receipt_id in ids_a
        assert rec_b.receipt_id not in ids_a

        res_b = await client.get("/api/v1/receipts", headers={"Authorization": f"Bearer {token_b}"})
        assert res_b.status_code == 200
        ids_b = [r["id"] for r in res_b.json()["receipts"]]
        assert rec_b.receipt_id in ids_b
        assert rec_a.receipt_id not in ids_b

        res_unauth = await client.get(
            "/api/v1/receipts", headers={"Authorization": "Bearer bad-token"}
        )
        assert res_unauth.status_code == 401
