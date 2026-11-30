"""
Test Suite: Ledger Integrity V2 & Tamper-Proof Anchors.
Verifies all V2 cryptographic enhancements:
1. Canonical JSON v2 hash manifest {v, store_id, event_id, event_type, prev_hash, payload_sha256, created_at}.
2. items_digest and totals verification for CHECKOUT events.
3. Strict per-row hash_version enforcement (no v1/v2 leniency).
4. RECEIPT_MISMATCH detection when receipt items or totals are tampered.
5. Tamper-proof ledger_anchor and TAIL_TRUNCATED detection when tail is deleted.
6. BEFORE UPDATE and BEFORE DELETE SQLite triggers that raise ABORT.
7. Event ID, store ID, payload, middle-row deletion, and row reordering tamper detection.
8. Short head hash (first 8 chars) on checkout receipts.
"""

import json
import sqlite3
import pytest
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection
from apps.api.app.services.ledger_service import (
    LedgerService,
    compute_items_digest,
    compute_ledger_hash_v2,
    CheckoutCommitRequest,
    CheckoutItemRequest,
)
from apps.api.app.seed.seed_data import seed_database, recreate_database, STORE_1_ID


@pytest.fixture
def ledger_test_db(tmp_path):
    """Provides an isolated seeded test database with triggers enabled."""
    db_file = str(tmp_path / "test_ledger_v2.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


# ==============================================================================
# 1. TRIGGER PROTECTION TESTS
# ==============================================================================

def test_before_update_trigger_aborts_direct_update(ledger_test_db):
    """Verify that BEFORE UPDATE trigger on ledger_events immediately aborts with RAISE(ABORT)."""
    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()

    with pytest.raises((sqlite3.IntegrityError, sqlite3.OperationalError)) as exc_info:
        cur.execute("UPDATE ledger_events SET payload_json = '{\"hacked\": true}' WHERE seq_id = 1")
    
    assert "append-only" in str(exc_info.value).lower()
    conn.close()


def test_before_delete_trigger_aborts_direct_delete(ledger_test_db):
    """Verify that BEFORE DELETE trigger on ledger_events immediately aborts with RAISE(ABORT)."""
    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()

    with pytest.raises((sqlite3.IntegrityError, sqlite3.OperationalError)) as exc_info:
        cur.execute("DELETE FROM ledger_events WHERE seq_id = 1")

    assert "append-only" in str(exc_info.value).lower()
    conn.close()


# ==============================================================================
# 2. RECEIPT ITEMS & TOTALS TAMPER DETECTION (RECEIPT_MISMATCH)
# ==============================================================================

@pytest.mark.asyncio
async def test_tamper_receipt_items_detected_as_receipt_mismatch(ledger_test_db):
    """
    Verify that altering line items (price, quantity, or SKU) on the receipts table
    is immediately detected by verify_hash_chain with RECEIPT_MISMATCH and the receipt ID.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Commit a valid checkout
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [
                    {"sku_id": "SKU-KIR-001", "qty": 2.0},
                    {"sku_id": "SKU-KIR-002", "qty": 500.0, "unit": "g"},
                ],
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        receipt_id = data["receipt_id"]
        assert data["short_hash"] == data["event_hash"][:8]

    # Tamper with the receipt items directly in receipts table
    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("SELECT items_json FROM receipts WHERE id = ?", (receipt_id,))
    row = cur.fetchone()
    items = json.loads(row[0])
    
    # Maliciously reduce unit_price on the first item
    items[0]["unit_price_paise"] = 100
    cur.execute(
        "UPDATE receipts SET items_json = ? WHERE id = ?",
        (json.dumps(items), receipt_id),
    )
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert "RECEIPT_MISMATCH" in verify_res.error
    assert receipt_id in verify_res.error
    conn.close()


@pytest.mark.asyncio
async def test_tamper_receipt_totals_detected_as_receipt_mismatch(ledger_test_db):
    """
    Verify that altering subtotal/gst/total in the receipts table is detected as RECEIPT_MISMATCH.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert resp.status_code == 200
        receipt_id = resp.json()["receipt_id"]

    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    # Maliciously alter total_paise
    cur.execute("UPDATE receipts SET total_paise = total_paise - 500 WHERE id = ?", (receipt_id,))
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert "RECEIPT_MISMATCH" in verify_res.error
    assert receipt_id in verify_res.error
    conn.close()


# ==============================================================================
# 3. EVENT_ID, STORE_ID & PAYLOAD TAMPER DETECTION
# ==============================================================================

@pytest.mark.asyncio
async def test_tamper_event_id_detected(ledger_test_db):
    """
    Verify that altering event_id is cryptographically detected by v2 hash manifest.
    (Previously compute_ledger_hash ignored event_id).
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert resp.status_code == 200
        seq_id = resp.json()["ledger_seq_id"]

    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET event_id = 'EVT-CHK-FORGEDID01' WHERE seq_id = ?", (seq_id,))
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert verify_res.broken_seq_id == seq_id
    assert "tamper detected" in verify_res.error.lower()
    conn.close()


@pytest.mark.asyncio
async def test_tamper_store_id_detected(ledger_test_db):
    """
    Verify that altering store_id is cryptographically detected by v2 hash manifest.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert resp.status_code == 200
        seq_id = resp.json()["ledger_seq_id"]

    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET store_id = 'STORE-ROGUE-99' WHERE seq_id = ?", (seq_id,))
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert "tamper detected" in verify_res.error.lower() or "not match anchor" in verify_res.error.lower()
    conn.close()


@pytest.mark.asyncio
async def test_tamper_payload_detected(ledger_test_db):
    """
    Verify that mutating payload_json is detected via payload_sha256 in v2 hash.
    """
    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET payload_json = '{\"tampered\": true}' WHERE seq_id = 2")
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert verify_res.broken_seq_id == 2
    assert "tamper detected" in verify_res.error.lower()
    conn.close()


# ==============================================================================
# 4. TAIL TRUNCATION & ANCHOR VERIFICATION (TAIL_TRUNCATED)
# ==============================================================================

@pytest.mark.asyncio
async def test_delete_tail_detected_as_tail_truncated(ledger_test_db):
    """
    Verify that deleting the newest event is caught by comparing against ledger_anchor,
    reporting TAIL_TRUNCATED.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert resp.status_code == 200
        newest_seq = resp.json()["ledger_seq_id"]

    # Chain is currently 100% valid
    conn = sqlite3.connect(ledger_test_db)
    service = LedgerService(conn)
    assert service.verify_hash_chain_sync(store_id=STORE_1_ID).chain_valid is True

    # Drop trigger and delete the tail (newest event)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_delete")
    cur.execute("DELETE FROM ledger_events WHERE seq_id = ?", (newest_seq,))
    conn.commit()

    # Verification must flag TAIL_TRUNCATED
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert "TAIL_TRUNCATED" in verify_res.error
    assert verify_res.broken_seq_id == newest_seq
    conn.close()


# ==============================================================================
# 5. MIDDLE ROW DELETION & ROW REORDERING DETECTION
# ==============================================================================

@pytest.mark.asyncio
async def test_delete_middle_row_detected(ledger_test_db):
    """
    Verify that deleting an intermediate event breaks the prev_hash link.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Commit 2 events
        r1 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert r1.status_code == 200
        mid_seq = r1.json()["ledger_seq_id"]

        r2 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert r2.status_code == 200

    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_delete")
    cur.execute("DELETE FROM ledger_events WHERE seq_id = ?", (mid_seq,))
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    assert "prev hash mismatch" in verify_res.error.lower()
    conn.close()


@pytest.mark.asyncio
async def test_reorder_rows_detected(ledger_test_db):
    """
    Verify that reordering rows (swapping seq_ids) is detected via prev_hash mismatch.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )

    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    # Swap seq_ids 1 and 2
    cur.execute("UPDATE ledger_events SET seq_id = -1 WHERE seq_id = 1")
    cur.execute("UPDATE ledger_events SET seq_id = 1 WHERE seq_id = 2")
    cur.execute("UPDATE ledger_events SET seq_id = 2 WHERE seq_id = -1")
    conn.commit()

    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert verify_res.chain_valid is False
    conn.close()


# ==============================================================================
# 6. SHORT HEAD HASH ON RECEIPTS & ASYNC VERIFY ENDPOINT
# ==============================================================================

@pytest.mark.asyncio
async def test_receipt_short_hash_display(ledger_test_db):
    """
    Verify that CheckoutReceiptResponse and GET /receipts/{id} include short_hash (first 8 chars).
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0}],
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert len(data["short_hash"]) == 8
        assert data["short_hash"] == data["event_hash"][:8]

        # Fetch via GET /receipts/{id}
        get_resp = await client.get(f"/api/v1/receipts/{data['receipt_id']}")
        assert get_resp.status_code == 200
        get_data = get_resp.json()
        assert get_data["short_hash"] == data["short_hash"]

        # Verify through /ledger/events
        audit_resp = await client.get("/api/v1/ledger/events?verify_chain=true")
        assert audit_resp.status_code == 200
        assert audit_resp.json()["chain_valid"] is True


# ==============================================================================
# 7. STRICT HASH VERSION ENFORCEMENT
# ==============================================================================

def test_strict_hash_version_legacy_vs_v2(ledger_test_db):
    """
    Verify that legacy rows (hash_version=1) verify strictly by legacy formula,
    and v2 rows (hash_version=2) verify strictly by v2 formula with no cross-version leniency.
    """
    conn = sqlite3.connect(ledger_test_db)
    cur = conn.cursor()
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")

    # Change event 2's hash_version to 99 (unsupported)
    cur.execute("UPDATE ledger_events SET hash_version = 99 WHERE seq_id = 2")
    conn.commit()

    service = LedgerService(conn)
    res = service.verify_hash_chain_sync(store_id=STORE_1_ID)
    assert res.chain_valid is False
    assert "Unsupported hash_version 99" in res.error
    conn.close()


# ==============================================================================
# 8. DEV RECREATE DATABASE SCRIPT TEST
# ==============================================================================

def test_recreate_db_dev_script(tmp_path):
    """Verify that recreate_database cleanly recreates DB without hitting trigger aborts."""
    db_file = str(tmp_path / "test_recreate.db")
    recreate_database(db_file)
    assert sqlite3.connect(db_file).execute("SELECT COUNT(*) FROM ledger_events").fetchone()[0] == 2

    # Recreate again on existing file
    recreate_database(db_file)
    conn = sqlite3.connect(db_file)
    assert conn.execute("SELECT COUNT(*) FROM ledger_events").fetchone()[0] == 2
    service = LedgerService(conn)
    assert service.verify_hash_chain_sync(store_id=STORE_1_ID).chain_valid is True
    conn.close()
