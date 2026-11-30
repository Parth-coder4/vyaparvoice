"""
VyaparVoice v2.0 - Test Suite for Fix 17 (Checkout client_receipt_id Idempotency)
and Fix 19 (Honest Outbox Worker with HTTP Sync, Backoff, Claim Recovery, Store Scoping).
"""

import sqlite3
import time
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.core.config import Settings, settings
from apps.api.app.main import app
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.auth_service import sign_session_token
from apps.api.app.workers.outbox_worker import OutboxWorker


def _make_store_token(store_id: str, phone: str, device_key: str) -> str:
    now = int(time.time())
    return sign_session_token(
        {
            "store_id": store_id,
            "phone": phone,
            "device_key": device_key,
            "token_version": 1,
            "iat": now,
            "exp": now + 3600,
        }
    )


@pytest.fixture
def fresh_db(tmp_path):
    """Provides an isolated seeded SQLite database and restores settings afterward."""
    db_file = str(tmp_path / "test_fixes_17_19.db")
    orig_db = settings.SQLITE_DB_PATH
    orig_url = settings.SYNC_TARGET_URL
    orig_token = settings.SYNC_AUTH_TOKEN
    orig_max = settings.OUTBOX_MAX_ATTEMPTS
    orig_timeout = settings.OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS

    settings.SQLITE_DB_PATH = db_file
    settings.SYNC_TARGET_URL = None
    settings.SYNC_AUTH_TOKEN = None
    settings.OUTBOX_MAX_ATTEMPTS = 5
    settings.OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS = 300

    seed_database(db_path=db_file, force_reseed=True)
    try:
        yield db_file
    finally:
        settings.SQLITE_DB_PATH = orig_db
        settings.SYNC_TARGET_URL = orig_url
        settings.SYNC_AUTH_TOKEN = orig_token
        settings.OUTBOX_MAX_ATTEMPTS = orig_max
        settings.OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS = orig_timeout


def _seed_second_store(db_path: str, store_id: str = "STORE-002") -> None:
    conn = sqlite3.connect(db_path)
    conn.execute(
        """
        INSERT INTO stores (id, shop_name, city, owner_phone, device_key, active_mode, created_at)
        VALUES (?, 'Second Store', 'Delhi', '9876500002', 'DEV-002', 'kirana', '2026-11-23T10:00:00Z')
        """,
        (store_id,),
    )
    conn.execute(
        """
        INSERT INTO skus (
            id, store_id, mode, name, base_unit, pack_unit, pack_size,
            mrp_paise, price_basis_qty, cost_paise, gst_rate_bps, stock_base_qty
        ) VALUES ('SKU-S2-001', ?, 'kirana', 'Test Atta', 'kg', 'bag', 1.0, 5000, 1, 4000, 0, 20.0)
        """,
        (store_id,),
    )
    conn.commit()
    conn.close()


# =====================================================================
# FIX 17: BACKEND CHECKOUT IDEMPOTENCY
# =====================================================================


@pytest.mark.asyncio
async def test_fix_17_checkout_idempotency_cash_no_double_deduction(fresh_db):
    """
    Repeating POST /api/v1/checkout/commit with the same client_receipt_id
    must return the exact original receipt without deducting stock or
    appending ledger_events / sync_outbox twice.
    """
    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    sku_before = conn.execute(
        "SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001' AND store_id = 'STORE-001'"
    ).fetchone()["stock_base_qty"]
    ledger_before = conn.execute(
        "SELECT COUNT(*) AS cnt FROM ledger_events WHERE store_id = 'STORE-001'"
    ).fetchone()["cnt"]
    conn.close()

    payload = {
        "mode": "kirana",
        "payment_mode": "cash",
        "track": "gst_pakka",
        "client_receipt_id": "idem-cash-001",
        "items": [{"sku_id": "SKU-KIR-001", "qty": 2, "unit": "pcs"}],
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await client.post("/api/v1/checkout/commit", json=payload)
        assert r1.status_code == 200, r1.text
        body1 = r1.json()

        r2 = await client.post("/api/v1/checkout/commit", json=payload)
        assert r2.status_code == 200, r2.text
        body2 = r2.json()

    assert body2["receipt_id"] == body1["receipt_id"]
    assert body2["event_hash"] == body1["event_hash"]
    assert body2["prev_hash"] == body1["prev_hash"]
    assert body2["ledger_seq_id"] == body1["ledger_seq_id"]
    assert body2["total_paise"] == body1["total_paise"]
    assert body2["created_at"] == body1["created_at"]

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    sku_after = conn.execute(
        "SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001' AND store_id = 'STORE-001'"
    ).fetchone()["stock_base_qty"]
    ledger_after = conn.execute(
        "SELECT COUNT(*) AS cnt FROM ledger_events WHERE store_id = 'STORE-001'"
    ).fetchone()["cnt"]
    receipt_count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM receipts WHERE store_id = 'STORE-001' AND client_receipt_id = 'idem-cash-001'"
    ).fetchone()["cnt"]
    outbox_count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM sync_outbox"
    ).fetchone()["cnt"]
    conn.close()

    assert sku_after == pytest.approx(sku_before - 2.0)
    assert ledger_after == ledger_before + 1
    assert receipt_count == 1
    assert outbox_count == 1


@pytest.mark.asyncio
async def test_fix_17_checkout_idempotency_udhaar_no_double_charge(fresh_db):
    """
    Repeating an udhaar checkout with customer_id and the same client_receipt_id
    must not charge the customer's khata balance twice.
    """
    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    cust = conn.execute(
        "SELECT id, balance_paise FROM khata_customers WHERE store_id = 'STORE-001' LIMIT 1"
    ).fetchone()
    conn.close()
    assert cust is not None
    cust_id = cust["id"]
    prev_balance = int(cust["balance_paise"])

    payload = {
        "mode": "kirana",
        "payment_mode": "udhaar",
        "track": "estimate",
        "customer_id": cust_id,
        "client_receipt_id": "idem-udhaar-001",
        "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await client.post("/api/v1/checkout/commit", json=payload)
        assert r1.status_code == 200, r1.text
        b1 = r1.json()

        r2 = await client.post("/api/v1/checkout/commit", json=payload)
        assert r2.status_code == 200, r2.text
        b2 = r2.json()

    assert b1["receipt_id"] == b2["receipt_id"]
    assert b1["track"] == "estimate"
    assert b1["gst_paise"] == 0
    assert b2["new_due_paise"] == prev_balance + b1["total_paise"]

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    after_balance = conn.execute(
        "SELECT balance_paise FROM khata_customers WHERE id = ? AND store_id = 'STORE-001'",
        (cust_id,),
    ).fetchone()["balance_paise"]
    conn.close()

    assert int(after_balance) == prev_balance + b1["total_paise"]


# =====================================================================
# FIX 19: HONEST OUTBOX WORKER & STORE-SCOPED SYNC API
# =====================================================================


def test_fix_19_config_empty_sync_strings_normalized_to_none():
    s = Settings(SYNC_TARGET_URL="   ", SYNC_AUTH_TOKEN="", ENVIRONMENT="development")
    assert s.SYNC_TARGET_URL is None
    assert s.SYNC_AUTH_TOKEN is None


@pytest.mark.asyncio
async def test_fix_19_unset_sync_target_leaves_rows_pending_and_sync_disabled(fresh_db):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r.status_code == 200

        worker = OutboxWorker()
        res = await worker.process_pending_outbox()
        assert res["processed"] == 0
        assert res["sync_enabled"] is False

        status_resp = await client.get("/api/v1/sync/outbox/status")
        assert status_resp.status_code == 200
        data = status_resp.json()
        assert data["sync_enabled"] is False
        assert data["pending_count"] == 1
        assert data["synced_count"] == 0
        assert data["failed_count"] == 0


@pytest.mark.asyncio
async def test_fix_19_2xx_marks_synced_and_sends_idempotency_and_auth_headers(fresh_db):
    captured_requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return httpx.Response(200, json={"ok": True})

    transport_app = ASGITransport(app=app)
    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "client_receipt_id": "outbox-2xx-001",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r.status_code == 200

    settings.SYNC_TARGET_URL = "https://sync.example.com/v1/events"
    settings.SYNC_AUTH_TOKEN = "secret-sync-token"

    worker = OutboxWorker()
    worker.set_transport(httpx.MockTransport(handler))
    try:
        res = await worker.process_pending_outbox()
        assert res["processed"] == 1
        assert res["synced"] == 1
        assert res["failed"] == 0
    finally:
        await worker.close_client()

    assert len(captured_requests) == 1
    req = captured_requests[0]
    assert req.headers["Idempotency-Key"].startswith("EVT-CHK-")
    assert req.headers["Authorization"] == "Bearer secret-sync-token"

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT status, attempts, last_error, claimed_at FROM sync_outbox").fetchone()
    conn.close()
    assert row["status"] == "synced"
    assert row["attempts"] == 1
    assert row["last_error"] is None
    assert row["claimed_at"] is None


@pytest.mark.asyncio
async def test_fix_19_500_increments_attempts_sets_last_error_and_backoff(fresh_db):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="upstream down")

    transport_app = ASGITransport(app=app)
    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r.status_code == 200

    settings.SYNC_TARGET_URL = "https://sync.example.com/v1/events"
    settings.OUTBOX_MAX_ATTEMPTS = 3

    worker = OutboxWorker()
    worker.set_transport(httpx.MockTransport(handler))
    try:
        res = await worker.process_pending_outbox()
        assert res["processed"] == 1
        assert res["synced"] == 0
        assert res["failed"] == 0

        # Immediate second run must NOT pick up the row because next_attempt_at is in the future
        res2 = await worker.process_pending_outbox()
        assert res2["processed"] == 0
    finally:
        await worker.close_client()

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT status, attempts, last_error, next_attempt_at FROM sync_outbox").fetchone()
    conn.close()
    assert row["status"] == "pending"
    assert row["attempts"] == 1
    assert "HTTP 500" in row["last_error"]
    assert row["next_attempt_at"] is not None
    assert datetime.fromisoformat(row["next_attempt_at"]) > datetime.now(timezone.utc)


@pytest.mark.asyncio
async def test_fix_19_max_attempts_marks_failed_and_manual_retry_resets(fresh_db):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, text="bad gateway")

    transport_app = ASGITransport(app=app)
    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r.status_code == 200

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    event_id = conn.execute("SELECT event_id FROM sync_outbox").fetchone()["event_id"]
    conn.execute("UPDATE sync_outbox SET attempts = 2 WHERE event_id = ?", (event_id,))
    conn.commit()
    conn.close()

    settings.SYNC_TARGET_URL = "https://sync.example.com/v1/events"
    settings.OUTBOX_MAX_ATTEMPTS = 3

    worker = OutboxWorker()
    worker.set_transport(httpx.MockTransport(handler))
    try:
        res = await worker.process_pending_outbox()
        assert res["processed"] == 1
        assert res["failed"] == 1
    finally:
        await worker.close_client()

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT status, attempts FROM sync_outbox WHERE event_id = ?", (event_id,)).fetchone()
    conn.close()
    assert row["status"] == "failed"
    assert row["attempts"] == 3

    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        retry_resp = await client.post(f"/api/v1/sync/outbox/{event_id}/retry")
        assert retry_resp.status_code == 200
        assert retry_resp.json()["reset_count"] == 1
        assert retry_resp.json()["status"] == "pending"

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    row_after = conn.execute(
        "SELECT status, attempts, last_error, next_attempt_at FROM sync_outbox WHERE event_id = ?",
        (event_id,),
    ).fetchone()
    conn.close()
    assert row_after["status"] == "pending"
    assert row_after["attempts"] == 0
    assert row_after["last_error"] is None
    assert row_after["next_attempt_at"] is None


@pytest.mark.asyncio
async def test_fix_19_stale_in_flight_claim_recovery(fresh_db):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True})

    transport_app = ASGITransport(app=app)
    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r.status_code == 200

    stale_time = (datetime.now(timezone.utc) - timedelta(seconds=600)).isoformat()
    conn = sqlite3.connect(fresh_db)
    conn.execute(
        "UPDATE sync_outbox SET status = 'in_flight', claimed_at = ?",
        (stale_time,),
    )
    conn.commit()
    conn.close()

    settings.SYNC_TARGET_URL = "https://sync.example.com/v1/events"
    settings.OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS = 300

    worker = OutboxWorker()
    worker.set_transport(httpx.MockTransport(handler))
    try:
        res = await worker.process_pending_outbox()
        assert res["processed"] == 1
        assert res["synced"] == 1
    finally:
        await worker.close_client()

    conn = sqlite3.connect(fresh_db)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT status, claimed_at FROM sync_outbox").fetchone()
    conn.close()
    assert row["status"] == "synced"
    assert row["claimed_at"] is None


@pytest.mark.asyncio
async def test_fix_19_outbox_status_and_retry_scoped_by_store_id(fresh_db):
    _seed_second_store(fresh_db, "STORE-002")
    token_s1 = _make_store_token("STORE-001", "9876543210", "DEV-001")
    token_s2 = _make_store_token("STORE-002", "9876500002", "DEV-002")

    transport_app = ASGITransport(app=app)
    async with AsyncClient(transport=transport_app, base_url="http://test") as client:
        # Commit 1 checkout in STORE-001 and 2 checkouts in STORE-002
        r1 = await client.post(
            "/api/v1/checkout/commit",
            headers={"Authorization": f"Bearer {token_s1}"},
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1, "unit": "pcs"}],
            },
        )
        assert r1.status_code == 200

        for idx in range(2):
            r2 = await client.post(
                "/api/v1/checkout/commit",
                headers={"Authorization": f"Bearer {token_s2}"},
                json={
                    "mode": "kirana",
                    "payment_mode": "cash",
                    "items": [{"sku_id": "SKU-S2-001", "qty": 1, "unit": "kg"}],
                },
            )
            assert r2.status_code == 200

        s1_status = await client.get(
            "/api/v1/sync/outbox/status",
            headers={"Authorization": f"Bearer {token_s1}"},
        )
        s2_status = await client.get(
            "/api/v1/sync/outbox/status",
            headers={"Authorization": f"Bearer {token_s2}"},
        )
        assert s1_status.status_code == 200
        assert s2_status.status_code == 200
        assert s1_status.json()["pending_count"] == 1
        assert s2_status.json()["pending_count"] == 2

        # Mark STORE-002's events failed and verify STORE-001 cannot retry them
        conn = sqlite3.connect(fresh_db)
        conn.row_factory = sqlite3.Row
        s2_evt = conn.execute(
            "SELECT event_id FROM ledger_events WHERE store_id = 'STORE-002' LIMIT 1"
        ).fetchone()["event_id"]
        conn.execute("UPDATE sync_outbox SET status = 'failed' WHERE event_id = ?", (s2_evt,))
        conn.commit()
        conn.close()

        cross_retry = await client.post(
            f"/api/v1/sync/outbox/{s2_evt}/retry",
            headers={"Authorization": f"Bearer {token_s1}"},
        )
        assert cross_retry.status_code == 404

        own_retry = await client.post(
            f"/api/v1/sync/outbox/{s2_evt}/retry",
            headers={"Authorization": f"Bearer {token_s2}"},
        )
        assert own_retry.status_code == 200
        assert own_retry.json()["reset_count"] == 1
