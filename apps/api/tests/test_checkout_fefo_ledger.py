"""
VyaparVoice v2.0 - Core Financial, FEFO, and Audit Ledger Test Suite.
Contract Version: v1.0 (FEAT-1, E6, E7, E8, R1, R2, R3, C2, C4).

Tests Covered:
1. All 3 Retail Modes:
   - Kirana: Nariyal tel + paav chini -> Rs 94 udhaar -> Raju Sharma reconciliation.
   - Medical: Augmentin 625 Duo Schedule H loose tabs + Dolo 650 OOS salt substitute.
   - Electrical: Finolex 2.5mm wire 15m cut (75m left, 24M warranty) + Havells 0.78 MCB 2PC clarification.
2. FEFO Batch Selection:
   - Earliest expiry date picked first; returned batches and zero stock batches skipped.
3. OOS Salt Substitute:
   - Dolo 650 (OTC, 0 stock) -> Calpol 650 (12 strips in stock, 3200 paise).
4. 2PC Clarification (0.85 Confidence Floor):
   - Havells MCB at confidence 0.78 returns clarification options without mutating cart.
5. Raju Sharma Udhaar Balance Reconciliation:
   - Rs 246 (24600 paise) prev + Rs 94 (9400 paise) today = Rs 340 (34000 paise) due.
6. Dual-Track GST Split:
   - gst_pakka: subtotal_paise + gst_paise == total_paise.
   - estimate: gst_paise == 0, subtotal_paise == total_paise.
7. SHA-256 Hash Chain Integrity and Tamper Detection:
   - Untampered ledger passes 100% verification.
   - Mutated payload, altered hash, or broken prev_hash link is detected with broken_seq_id.
"""

import sqlite3
import pytest
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.catalog_service import SkuItem, SkuBatch
from apps.api.app.services.phonetic_matcher import CANONICAL_SKUS
from apps.api.app.services.unit_fefo_engine import (
    normalize_bulk_to_loose,
    pick_fefo_batch,
    find_salt_substitute,
    evaluate_2pc_clarification,
    calculate_gst_split,
)
from apps.api.app.services.ledger_service import (
    LedgerService,
    CheckoutCommitRequest,
)


@pytest.fixture
def fresh_test_db(tmp_path):
    """Provides an isolated seeded test SQLite database for each test function."""
    db_file = str(tmp_path / "test_checkout_fefo.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


# =====================================================================
# 1. BULK-TO-LOOSE NORMALIZATION & FEFO ENGINE UNIT TESTS
# =====================================================================

def test_bulk_to_loose_augmentin_loose_tabs():
    """Augmentin 625 Duo: 4 tabs cut from stock (40 tabs) -> 36 tabs remaining in stock."""
    sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-MED-003")
    res = normalize_bulk_to_loose(sku, qty_input=4.0, unit_input="tab")

    assert res["qty_base"] == 4.0
    assert res["base_unit"] == "tab"
    assert res["unit_price_paise"] == 2010
    assert res["line_total_paise"] == 8040  # 4 * 2010 = 8040 paise (Rs 80.40)
    # Fix 5: Real remaining stock: stock_base_qty (40.0) - qty_base (4.0) = 36.0
    assert res["remaining_base_qty"] == 36.0


def test_bulk_to_loose_finolex_wire_cut():
    """Finolex 2.5mm: 15m cut from stock (450m) -> 435m remaining, Rs 540 line total."""
    sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-ELE-001")
    res = normalize_bulk_to_loose(sku, qty_input=15.0, unit_input="m")

    assert res["qty_base"] == 15.0
    assert res["base_unit"] == "m"
    assert res["unit_price_paise"] == 3600  # Rs 36.00/m
    assert res["line_total_paise"] == 54000  # 15 * 3600 = 54000 paise (Rs 540.00)
    # Fix 5: Real remaining stock: stock_base_qty (450.0) - qty_base (15.0) = 435.0
    assert res["remaining_base_qty"] == 435.0


def test_bulk_to_loose_parle_g_peti_to_packets():
    """Parle-G 80g: 8 peti x 24 pkts = 192 packets."""
    sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-KIR-005")
    res = normalize_bulk_to_loose(sku, qty_input=8.0, unit_input="peti")

    assert res["qty_base"] == 192.0  # 8 * 24 = 192 packets
    assert res["base_unit"] == "pkt"
    assert res["unit_price_paise"] == 24000  # 24 * 1000 = 24000 paise per peti
    assert res["line_total_paise"] == 192000  # 8 * 24000 = 192000 paise (Rs 1,920.00)


def test_bulk_to_loose_chini_paav_kg_to_grams():
    """Chini Loose: 0.25 kg (paav) = 250 g, Rs 74 line total."""
    sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-KIR-002")
    res = normalize_bulk_to_loose(sku, qty_input=0.25, unit_input="kg")

    assert res["qty_base"] == 250.0  # 0.25 * 1000 = 250 g
    assert res["base_unit"] == "g"
    assert res["line_total_paise"] == 7400  # Rs 74.00


def test_fefo_batch_selection_logic():
    """FEFO selects earliest expiring valid batch; skips returned & 0 stock batches."""
    batches = [
        SkuBatch(batch_id="B3", batch_no="RET-01", expiry_date="2026-10-31", qty_base=10.0, mrp_paise=100, returned_flag=True),
        SkuBatch(batch_id="B4", batch_no="ZERO-01", expiry_date="2026-11-01", qty_base=0.0, mrp_paise=100, returned_flag=False),
        SkuBatch(batch_id="B2", batch_no="EXP-LATER", expiry_date="2027-08-31", qty_base=50.0, mrp_paise=100, returned_flag=False),
        SkuBatch(batch_id="B1", batch_no="EXP-SOON", expiry_date="2026-12-11", qty_base=25.0, mrp_paise=100, returned_flag=False),
    ]

    selected = pick_fefo_batch(batches, qty_base_needed=5.0)
    assert selected is not None
    assert selected.batch_id == "B1"
    assert selected.batch_no == "EXP-SOON"
    assert selected.expiry_date == "2026-12-11"


def test_fefo_batch_selection_augmentin():
    """Augmentin 625 Duo auto selects Batch AUG-2409 Exp 2027-08-31."""
    sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-MED-003")
    batch = pick_fefo_batch(sku.batches)
    assert batch is not None
    assert batch.batch_no == "AUG-2409"
    assert batch.expiry_date == "2027-08-31"


# =====================================================================
# 2. OOS SALT SUBSTITUTE & 2PC CLARIFICATION TESTS
# =====================================================================

def test_oos_salt_substitute_dolo_to_calpol():
    """Dolo 650 (OTC, 0 stock) returns salt substitute Calpol 650 (12 strips in stock)."""
    dolo = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-MED-001")
    assert dolo.stock_base_qty == 0.0
    assert dolo.schedule_class == "OTC"

    sub = find_salt_substitute(dolo, CANONICAL_SKUS)
    assert sub is not None
    assert sub.requested_sku == dolo.name
    assert sub.salt_name == "Paracetamol 650mg"
    assert sub.substitute_sku_id == "SKU-MED-002"
    # Fix 8: Dynamic product name without hardcoding
    assert sub.substitute_name == "Calpol 650 Tablet"
    assert sub.strips_in_stock == 12
    assert sub.mrp_paise == 3200
    assert "Calpol 650" in sub.prompt_hi
    assert sub.requires_prescription_confirmation is False


def test_2pc_clarification_havells_mcb():
    """Havells MCB at 0.78 confidence triggers 2PC VoiceClarification without cart mutation."""
    options = [
        {"sku_id": "SKU-ELE-002", "label": "16 Amp (Solah)", "rating": "16A", "mrp_paise": 19500},
        {"sku_id": "SKU-ELE-003", "label": "32 Amp (Battis)", "rating": "32A", "mrp_paise": 24500},
    ]
    clar = evaluate_2pc_clarification(
        confidence=0.78,
        prompt_hi="Havells MCB mein kaunsa rating chahiye? 16 Amp (Solah) ya 32 Amp (Battis)?",
        options=options,
    )
    assert clar is not None
    assert clar.confidence == 0.78
    assert len(clar.options) == 2
    assert clar.options[0]["rating"] == "16A"
    assert clar.options[1]["rating"] == "32A"

    # Confident match >= 0.85 should NOT trigger clarification
    clar_confident = evaluate_2pc_clarification(
        confidence=0.92,
        prompt_hi="Clarification",
        options=options,
    )
    assert clar_confident is None


# =====================================================================
# 3. DUAL-TRACK GST SPLIT MATH TESTS
# =====================================================================

def test_gst_split_pakka_vs_estimate():
    """Verify exact integer paise GST split: subtotal + gst == total on pakka, gst=0 on estimate."""
    items = [
        {"line_total_paise": 2000, "gst_rate_bps": 500},   # Rs 20.00 @ 5% GST -> ~95 paise GST
        {"line_total_paise": 7400, "gst_rate_bps": 0},     # Rs 74.00 @ 0% GST -> 0 paise GST
        {"line_total_paise": 54000, "gst_rate_bps": 1800}, # Rs 540.00 @ 18% GST -> 8237 paise GST
    ]
    # Total = 2000 + 7400 + 54000 = 63400 paise

    # 1. gst_pakka track
    subtotal, gst, total = calculate_gst_split(items, track="gst_pakka")
    assert total == 63400
    assert gst > 0
    assert subtotal + gst == total

    # 2. estimate track
    subtotal_est, gst_est, total_est = calculate_gst_split(items, track="estimate")
    assert total_est == 63400
    assert gst_est == 0
    assert subtotal_est == 63400


# =====================================================================
# 4. ENDPOINT TESTS (E6, E7, E8) ACROSS ALL 3 MODES
# =====================================================================

@pytest.mark.asyncio
async def test_endpoint_e6_voice_parse_kirana_mode(fresh_test_db):
    """E6: Kirana voice parse extracts Raju Sharma Udhaar Rs 94 (9400 paise)."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "kirana",
                "transcript": "20 wala nariyal tel, paav chini, Raju ke khate mein",
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["customer_name"] == "Raju Sharma"
        assert data["payment_mode"] == "udhaar"
        assert data["engine_mode"] in ["web_speech", "browser_web_speech", "cloud", "offline_fallback"]

        # 2000 + 7400 = 9400 paise
        line_totals = [d["line_total_paise"] for d in data["deltas"]]
        assert sum(line_totals) == 9400
        assert 2000 in line_totals
        assert 7400 in line_totals


@pytest.mark.asyncio
async def test_endpoint_e6_voice_parse_medical_mode(fresh_test_db):
    """E6: Medical voice parse handles Schedule H Augmentin FEFO & Calpol 650 substitute."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "medical",
                "transcript": "Augmentin 625 Duo 4 tabs aur Dolo 650",
            },
        )
        assert resp.status_code == 200
        data = resp.json()

        # Delta check
        assert len(data["deltas"]) == 1
        delta = data["deltas"][0]
        assert "Augmentin" in delta["sku_name"]
        assert delta["qty_input"] == 4.0
        assert delta["unit_input"] == "tab"
        assert delta["schedule_class"] == "H"
        assert delta["batch_no"] == "AUG-2409"
        assert delta["expiry_date"] in ["08/27", "2027-08-31"]

        # Salt substitute check
        assert data["salt_substitute"] is not None
        assert "Dolo" in data["salt_substitute"]["requested_sku"]
        assert data["salt_substitute"]["substitute_name"] == "Calpol 650"
        assert data["salt_substitute"]["strips_in_stock"] == 12


@pytest.mark.asyncio
async def test_endpoint_e6_voice_parse_electrical_mode(fresh_test_db):
    """E6: Electrical voice parse handles Finolex 15m cut (75m left, 24M warranty) & 0.78 MCB."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "electrical",
                "transcript": "Finolex 2.5mm wire 15m and Havells MCB",
            },
        )
        assert resp.status_code == 200
        data = resp.json()

        # Wire cut
        assert len(data["deltas"]) == 1
        delta = data["deltas"][0]
        assert "Finolex" in delta["sku_name"]
        assert delta["qty_input"] == 15.0
        assert delta["remaining_base_qty"] == 75.0
        assert delta["warranty_months"] == 24
        assert delta["line_total_paise"] == 54000

        # MCB 2PC Clarification (cart not mutated)
        assert data["clarification"] is not None
        assert data["clarification"]["confidence"] == 0.78
        assert len(data["clarification"]["options"]) == 2


@pytest.mark.asyncio
async def test_endpoint_e7_voice_tts(fresh_test_db):
    """E7: Voice TTS returns valid response with browser fallback support."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/tts",
            json={"text": "Raju Sharma ke khate mein kul chauranve rupaye darj hain.", "language": "hi-IN"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert "audio_b64" in data
        assert data["mime_type"] == "audio/wav"
        assert "fallback_browser_tts" in data


# =====================================================================
# 5. RAJU SHARMA RECONCILIATION & E8 CHECKOUT COMMIT TESTS
# =====================================================================

@pytest.mark.asyncio
async def test_endpoint_e8_raju_sharma_reconciliation(fresh_test_db):
    """
    E8: Raju Sharma Udhaar reconciliation:
    Previous Due: Rs 246 (24600 paise)
    Today Bill: Rs 94 (9400 paise)
    New Due: Rs 340 (34000 paise)
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        items = [
            {
                "sku_id": "SKU-KIR-001",
                "sku_name": "Nariyal Tel (20 wala pack)",
                "qty": 1.0,
                "unit": "pkt",
                "qty_base": 1.0,
                "base_unit": "pkt",
                "unit_price_paise": 2000,
                "line_total_paise": 2000,
                "gst_rate_bps": 500,
            },
            {
                "sku_id": "SKU-KIR-002",
                "sku_name": "Chini (Loose)",
                "qty": 0.25,
                "unit": "kg",
                "qty_base": 250.0,
                "base_unit": "g",
                "unit_price_paise": 29600,
                "line_total_paise": 7400,
                "gst_rate_bps": 0,
            },
        ]

        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "track": "gst_pakka",
                "customer_name": "Raju Sharma",
                "items": items,
            },
        )
        assert resp.status_code == 200
        data = resp.json()

        # Reconciled math checks
        assert data["total_paise"] == 9400  # Rs 94.00
        assert data["prev_due_paise"] == 24600  # Rs 246.00
        assert data["new_due_paise"] == 34000  # Rs 340.00 (24600 + 9400)
        assert data["customer_name"] == "Raju Sharma"
        assert data["payment_mode"] == "udhaar"
        assert len(data["event_hash"]) == 64
        assert len(data["prev_hash"]) == 64

        # Verify database rows directly in SQLite
        conn = sqlite3.connect(fresh_test_db)
        cur = conn.cursor()

        # 1. khata_customers updated
        cur.execute("SELECT balance_paise FROM khata_customers WHERE name LIKE '%Raju Sharma%'")
        db_balance = cur.fetchone()[0]
        assert db_balance == 34000, f"Expected 34000 in DB, found {db_balance}"

        # 2. receipts inserted
        cur.execute("SELECT total_paise, prev_due_paise, new_due_paise FROM receipts WHERE id = ?", (data["receipt_id"],))
        rec = cur.fetchone()
        assert rec[0] == 9400
        assert rec[1] == 24600
        assert rec[2] == 34000

        # 3. sync_outbox queued
        cur.execute("SELECT status FROM sync_outbox WHERE event_id = ?", (data["receipt_id"].replace("REC-", "EVT-CHK-"),))
        # Outbox event might use event_id
        cur.execute("SELECT COUNT(*) FROM sync_outbox WHERE status = 'pending'")
        assert cur.fetchone()[0] >= 1

        # 4. Stock deducted
        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
        assert cur.fetchone()[0] == 71.0  # 72.0 - 1.0

        conn.close()


@pytest.mark.asyncio
async def test_endpoint_e8_medical_stock_deduction(fresh_test_db):
    """E8: Medical checkout commits Augmentin loose tablets and deducts from batch AUG-2409."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        items = [
            {
                "sku_id": "SKU-MED-003",
                "sku_name": "Augmentin 625 Duo Tablet",
                "qty": 4.0,
                "unit": "tab",
                "qty_base": 4.0,
                "base_unit": "tab",
                "unit_price_paise": 2010,
                "line_total_paise": 8040,
                "batch_no": "AUG-2409",
                "gst_rate_bps": 1200,
            }
        ]

        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": items,
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_paise"] == 8040
        assert data["payment_mode"] == "cash"

        # Verify stock deduction
        conn = sqlite3.connect(fresh_test_db)
        cur = conn.cursor()
        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-MED-003'")
        assert cur.fetchone()[0] == 36.0  # 40.0 - 4.0

        cur.execute("SELECT qty_base FROM sku_batches WHERE sku_id = 'SKU-MED-003' AND batch_no = 'AUG-2409'")
        assert cur.fetchone()[0] == 36.0
        conn.close()


# =====================================================================
# 6. SHA-256 HASH CHAIN TAMPER DETECTION TESTS
# =====================================================================

def test_ledger_hash_chain_validity(fresh_test_db):
    """Verify clean SHA-256 hash chain verification on untouched seeded database."""
    conn = sqlite3.connect(fresh_test_db)
    service = LedgerService(conn)
    res = service.verify_hash_chain_sync()
    assert res.chain_valid is True
    assert res.checked_count >= 2
    assert res.broken_seq_id is None
    conn.close()


@pytest.mark.asyncio
async def test_ledger_tamper_detection_modified_payload(fresh_test_db):
    """Verify that tampering with an event's payload immediately breaks the hash chain."""
    conn = sqlite3.connect(fresh_test_db)
    cur = conn.cursor()

    # Drop trigger to simulate out-of-band disk tampering
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    # Tamper with event #2's payload directly in SQLite
    cur.execute("UPDATE ledger_events SET payload_json = '{\"tampered\": true}' WHERE seq_id = 2")
    conn.commit()

    service = LedgerService(conn)
    res = service.verify_hash_chain_sync()
    assert res.chain_valid is False
    assert res.broken_seq_id == 2
    assert "tamper detected" in res.error.lower()
    conn.close()


@pytest.mark.asyncio
async def test_ledger_tamper_detection_modified_hash(fresh_test_db):
    """Verify that altering an event's hash directly in SQLite is detected."""
    conn = sqlite3.connect(fresh_test_db)
    cur = conn.cursor()

    fake_hash = "deadbeef" * 8
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET event_hash = ? WHERE seq_id = 2", (fake_hash,))
    conn.commit()

    service = LedgerService(conn)
    res = service.verify_hash_chain_sync()
    assert res.chain_valid is False
    assert res.broken_seq_id == 2
    conn.close()


@pytest.mark.asyncio
async def test_ledger_tamper_detection_broken_chain_link(fresh_test_db):
    """Verify that modifying prev_hash breaks the sequence link."""
    conn = sqlite3.connect(fresh_test_db)
    cur = conn.cursor()

    broken_prev = "1" * 64
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET prev_hash = ? WHERE seq_id = 2", (broken_prev,))
    conn.commit()

    service = LedgerService(conn)
    res = service.verify_hash_chain_sync()
    assert res.chain_valid is False
    assert res.broken_seq_id == 2
    assert "prev hash mismatch" in res.error.lower()
    conn.close()


@pytest.mark.asyncio
async def test_ledger_chain_extends_cleanly_after_checkout(fresh_test_db):
    """Verify hash chain remains 100% valid after multiple checkout commits."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # First commit
        resp1 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "estimate",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0, "line_total_paise": 2000}],
            },
        )
        assert resp1.status_code == 200

        # Second commit
        resp2 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "electrical",
                "payment_mode": "upi",
                "track": "gst_pakka",
                "items": [{"sku_id": "SKU-ELE-001", "qty": 15.0, "line_total_paise": 54000}],
            },
        )
        assert resp2.status_code == 200

        # Verify chain integrity
        conn = sqlite3.connect(fresh_test_db)
        service = LedgerService(conn)
        verify_res = service.verify_hash_chain_sync()
        assert verify_res.chain_valid is True
        assert verify_res.checked_count >= 4  # 2 seeded + 2 new
        assert verify_res.broken_seq_id is None
        conn.close()
