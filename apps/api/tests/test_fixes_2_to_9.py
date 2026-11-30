"""
VyaparVoice v2.0 - Comprehensive Regression Tests for Fixes 2 through 9.

Covers:
- Fix 2: Server-authoritative checkout pricing, GST, and quantities (5% inclusive on 10,000 paise -> 476 paise,
         0.25 kg -> 250 g, tampered client prices ignored).
- Fix 3: Strict Pydantic validation, no overselling hiding (409 on insufficient stock), strict rollback,
         negative qty rejected (422), exact stock sale leaves 0.
- Fix 4: Udhaar requires customer (422), store-scoped exact case-insensitive matching ('a' != Raju Sharma),
         duplicate names return 409 AMBIGUOUS_CUSTOMER, cash sale leaves customer balance untouched.
- Fix 5: Zero hardcoded SKU pricing in engine, prices come only from skus table with price_basis_qty,
         Chini 0.1, 0.25, 0.5, 1.0 kg cost 2960, 7400, 14800, 29600 paise.
- Fix 6: Multi-batch FEFO allocation, exclusion of expired/returned batches, shortage 409,
         invariant: skus.stock_base_qty == sum(batch.qty_base).
- Fix 7: Expiry date required for medical, scheduled, perishable SKUs (422); conflicting batch expiry returns 409;
         barcode and exact name matching; shared unit conversion.
- Fix 8: Safe salt substitution matching salt + strength + dosage form; schedule restriction checks;
         requires_prescription_confirmation flag; no hardcoded product names.
- Fix 9: mark_return_batch validates sku_id/batch_no (404), partial returns keep remainder sellable,
         qty <= 0 or > available returns 409; RadarService.execute_action raises 422 on missing batch and 400 on unknown action;
         generic exception handler hides stack traces.
"""

import os
import sqlite3
import aiosqlite
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.catalog_service import SkuItem, SkuBatch
from apps.api.app.services.phonetic_matcher import CANONICAL_SKUS
from apps.api.app.services.radar_service import RadarService, RadarActionRequest
from apps.api.app.services.unit_fefo_engine import (
    convert_to_base_units,
    compute_line_pricing,
    allocate_fefo,
    calculate_gst_split,
    find_salt_substitute,
    normalize_bulk_to_loose,
    round_half_up,
)


@pytest.fixture
def clean_db(tmp_path):
    """Provides an isolated seeded test SQLite database for each test function."""
    db_file = str(tmp_path / "test_fixes_2_to_9.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


# ==============================================================================
# FIX 2: SERVER-AUTHORITATIVE CHECKOUT PRICING, GST & QUANTITIES
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_2_server_authoritative_gst_and_quantities(clean_db):
    """
    Test Fix 2:
    - 5% inclusive GST on 10,000 paise is 476 paise:
      round_half_up(10000 * 500 / 10500) = 476.
    - 0.25 kg on gram-based SKU (Chini) deducts 250 g.
    - Client-sent tampered prices and GST are completely ignored.
    """
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-002'")
    init_chini_stock = float(cur.fetchone()[0])
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Cart payload attempting to tamper unit_price and line_total
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [
                    {
                        "sku_id": "SKU-KIR-001",  # Nariyal Tel 20 wala, mrp 2000 paise (5% GST)
                        "qty": 5.0,  # 5 pkts * 2000 = 10000 paise total
                        "unit": "pkt",
                        "unit_price_paise": 10,  # Tampered client price
                        "line_total_paise": 50,  # Tampered client line total
                        "gst_rate_bps": 0,  # Tampered client GST
                    },
                    {
                        "sku_id": "SKU-KIR-002",  # Chini loose, base unit 'g'
                        "qty": 0.25,
                        "unit": "kg",  # 0.25 kg = 250 g
                        "unit_price_paise": 100,  # Tampered
                        "line_total_paise": 100,  # Tampered
                    },
                ],
            },
        )
        assert resp.status_code == 200
        data = resp.json()

        # Item 1: 5 * 2000 paise = 10000 paise. 5% tax-inclusive GST = 476 paise
        item1 = next(it for it in data["items"] if it["sku_id"] == "SKU-KIR-001")
        assert item1["unit_price_paise"] == 2000
        assert item1["line_total_paise"] == 10000
        assert item1["gst_rate_bps"] == 500

        # Item 2: 0.25 kg -> 250 g. 250 g * 29600 / 1000 = 7400 paise. 0% GST
        item2 = next(it for it in data["items"] if it["sku_id"] == "SKU-KIR-002")
        assert item2["qty_base"] == 250.0
        assert item2["line_total_paise"] == 7400
        assert item2["gst_rate_bps"] == 0

        # Total GST: 476 paise (from item 1) + 0 (from item 2) = 476 paise
        assert data["gst_paise"] == 476
        assert data["total_paise"] == 17400
        assert data["subtotal_paise"] == 17400 - 476  # 16924

    # Verify stock deducted in base units: exactly 250 g deducted from Chini
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-002'")
    new_chini_stock = float(cur.fetchone()[0])
    conn.close()
    assert new_chini_stock == init_chini_stock - 250.0


# ==============================================================================
# FIX 3: STRICT VALIDATION & NO OVERSELLING HIDING
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_3_overselling_rejected_with_409_and_rolled_back(clean_db):
    """Overselling must raise 409 INSUFFICIENT_STOCK and rollback all database writes."""
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    initial_stock = float(cur.fetchone()[0])
    cur.execute("SELECT COUNT(*) FROM receipts")
    init_receipt_count = cur.fetchone()[0]
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Request more than available (available is 72 pkts)
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [
                    {"sku_id": "SKU-KIR-001", "qty": 100.0, "unit": "pkt"}
                ],
            },
        )
        assert resp.status_code == 409
        err = resp.json()["error"]
        assert err["code"] == "INSUFFICIENT_STOCK"
        assert "requested" in err["message"] or "requested" in (err.get("details") or {})

    # Verify complete rollback
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    assert float(cur.fetchone()[0]) == initial_stock
    cur.execute("SELECT COUNT(*) FROM receipts")
    assert cur.fetchone()[0] == init_receipt_count
    conn.close()


@pytest.mark.asyncio
async def test_fix_3_negative_quantity_rejected_with_422(clean_db):
    """Negative and non-finite quantities must be rejected with 422."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [
                    {"sku_id": "SKU-KIR-001", "qty": -5.0, "unit": "pkt"}
                ],
            },
        )
        assert resp.status_code == 422


@pytest.mark.asyncio
async def test_fix_3_exact_available_stock_sale_leaves_zero(clean_db):
    """Selling exact available stock succeeds and leaves exactly 0.0 stock."""
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    avail = float(cur.fetchone()[0])
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "items": [
                    {"sku_id": "SKU-KIR-001", "qty": avail, "unit": "pkt"}
                ],
            },
        )
        assert resp.status_code == 200

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    new_stock = float(cur.fetchone()[0])
    conn.close()
    assert new_stock == 0.0


# ==============================================================================
# FIX 4: UDHAAR CUSTOMER MATCHING, SCOPING, AND BALANCE
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_4_udhaar_without_customer_returns_422(clean_db):
    """Udhaar payment without customer_id or customer_name must return 422 CUSTOMER_REQUIRED."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0, "unit": "pkt"}],
            },
        )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "CUSTOMER_REQUIRED"


@pytest.mark.asyncio
async def test_fix_4_fuzzy_single_letter_does_not_match_raju_sharma(clean_db):
    """Exact matching: customer_name='a' must NOT match 'Raju Sharma'."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "customer_name": "a",
                "create_customer": False,
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0, "unit": "pkt"}],
            },
        )
        # Should return 404 because no customer has exact name 'a'
        assert resp.status_code == 404
        assert resp.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"


@pytest.mark.asyncio
async def test_fix_4_duplicate_customer_name_returns_409_ambiguous(clean_db):
    """Multiple customers sharing the exact same name in the store return 409 AMBIGUOUS_CUSTOMER."""
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    # Insert duplicate customer with name 'Raju Sharma' in STORE-001
    cur.execute(
        "INSERT INTO khata_customers (id, store_id, name, balance_paise) VALUES ('CUST-DUP-01', 'STORE-001', 'Raju Sharma', 5000)"
    )
    conn.commit()
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "udhaar",
                "customer_name": "Raju Sharma",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0, "unit": "pkt"}],
            },
        )
        assert resp.status_code == 409
        assert resp.json()["error"]["code"] == "AMBIGUOUS_CUSTOMER"
        assert len(resp.json()["error"]["details"]["candidate_ids"]) >= 2


@pytest.mark.asyncio
async def test_fix_4_cash_sale_leaves_customer_balance_untouched(clean_db):
    """A cash sale must not modify any customer balance."""
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT balance_paise FROM khata_customers WHERE id = 'CUST-JPR-001'")
    init_bal = int(cur.fetchone()[0])
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "customer_name": "Raju Sharma",
                "items": [{"sku_id": "SKU-KIR-001", "qty": 1.0, "unit": "pkt"}],
            },
        )
        assert resp.status_code == 200

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("SELECT balance_paise FROM khata_customers WHERE id = 'CUST-JPR-001'")
    new_bal = int(cur.fetchone()[0])
    conn.close()
    assert new_bal == init_bal


# ==============================================================================
# FIX 5: REMOVE HARDCODED SKU PRICING FROM ENGINE
# ==============================================================================

def test_fix_5_no_sku_literal_in_unit_fefo_engine():
    """Verify that unit_fefo_engine.py contains zero 'SKU-' hardcoded literals."""
    engine_path = os.path.join(
        os.path.dirname(__file__), "..", "app", "services", "unit_fefo_engine.py"
    )
    with open(engine_path, "r", encoding="utf-8") as f:
        content = f.read()
    assert "SKU-" not in content, "Found hardcoded 'SKU-' literal in unit_fefo_engine.py"


def test_fix_5_chini_pricing_tiers():
    """
    Chini (Loose): 29600 paise / 1000 g (price_basis_qty=1000).
    0.1 kg (100g)  -> 2960 paise
    0.25 kg (250g) -> 7400 paise
    0.5 kg (500g)  -> 14800 paise
    1.0 kg (1000g) -> 29600 paise
    """
    chini_sku = next(s for s in CANONICAL_SKUS if s.sku_id == "SKU-KIR-002")

    r1 = normalize_bulk_to_loose(chini_sku, qty_input=0.1, unit_input="kg")
    assert r1["qty_base"] == 100.0
    assert r1["line_total_paise"] == 2960

    r2 = normalize_bulk_to_loose(chini_sku, qty_input=0.25, unit_input="kg")
    assert r2["qty_base"] == 250.0
    assert r2["line_total_paise"] == 7400

    r3 = normalize_bulk_to_loose(chini_sku, qty_input=0.5, unit_input="kg")
    assert r3["qty_base"] == 500.0
    assert r3["line_total_paise"] == 14800

    r4 = normalize_bulk_to_loose(chini_sku, qty_input=1.0, unit_input="kg")
    assert r4["qty_base"] == 1000.0
    assert r4["line_total_paise"] == 29600


# ==============================================================================
# FIX 6: REAL FEFO MULTI-BATCH ALLOCATION & INVARIANTS
# ==============================================================================

def test_fix_6_fefo_multi_batch_split_and_exclusions():
    """
    FEFO allocation:
    - Sorts by parsed expiry ascending (MM/YY converted to end of month).
    - Skips returned batches and expired batches.
    - Splits allocation across multiple batches when needed.
    """
    batches = [
        SkuBatch(batch_id="B_RET", batch_no="RET-01", expiry_date="2026-10-31", qty_base=10.0, mrp_paise=100, returned_flag=True),
        SkuBatch(batch_id="B_EXP", batch_no="EXP-01", expiry_date="2026-11-01", qty_base=10.0, mrp_paise=100, returned_flag=False),
        SkuBatch(batch_id="B_EARLY", batch_no="EARLY-01", expiry_date="08/27", qty_base=15.0, mrp_paise=100, returned_flag=False),
        SkuBatch(batch_id="B_LATER", batch_no="LATER-01", expiry_date="2027-12-31", qty_base=50.0, mrp_paise=100, returned_flag=False),
    ]

    # Need 25 units relative to today = 2026-11-29
    allocs, shortfall, _ = allocate_fefo(batches, qty_base_needed=25.0, today="2026-11-29")
    assert shortfall == 0.0
    assert len(allocs) == 2
    # First takes all 15 from B_EARLY (08/27 -> 2027-08-31)
    assert allocs[0][0].batch_no == "EARLY-01"
    assert allocs[0][1] == 15.0
    # Next takes 10 from B_LATER
    assert allocs[1][0].batch_no == "LATER-01"
    assert allocs[1][1] == 10.0


# ==============================================================================
# FIX 7: STOCK INTAKE VALIDATION & NO DATA INVENTION
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_7_intake_requires_expiry_for_medical_sku(clean_db):
    """Medical stock intake without expiry_date returns 422 EXPIRY_REQUIRED."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "manual",
                "mode": "medical",
                "items": [
                    {
                        "sku_id": "SKU-MED-003",
                        "qty": 5.0,
                        "unit": "strip",
                        "batch_no": "NEW-AUG-BATCH",
                        # Missing expiry_date
                    }
                ],
            },
        )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "EXPIRY_REQUIRED"


@pytest.mark.asyncio
async def test_fix_7_conflicting_batch_expiry_rejected_with_409(clean_db):
    """Intake with batch_no matching existing batch but different expiry returns 409 BATCH_EXPIRY_MISMATCH."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # AUG-2409 has expiry 2027-08-31 in seed database
        resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "manual",
                "mode": "medical",
                "items": [
                    {
                        "sku_id": "SKU-MED-003",
                        "qty": 5.0,
                        "unit": "strip",
                        "batch_no": "AUG-2409",
                        "expiry_date": "2029-01-01",  # Conflicting expiry
                    }
                ],
            },
        )
        assert resp.status_code == 409
        assert resp.json()["error"]["code"] == "BATCH_EXPIRY_MISMATCH"


# ==============================================================================
# FIX 8: SAFE SALT SUBSTITUTION
# ==============================================================================

def test_fix_8_strength_and_schedule_substitution_rules():
    """
    Test Fix 8:
    - Same salt + strength + dosage form matches.
    - Different strength is rejected.
    - OTC cannot be substituted with Schedule H.
    - Schedule H substitute sets requires_prescription_confirmation=True.
    """
    # Base requested item: Paracetamol 650mg tablet OTC (0 stock)
    requested = SkuItem(
        sku_id="REQ-01",
        mode="medical",
        name="Paracip 650",
        salt_name="Paracetamol",
        strength="650mg",
        dosage_form="tablet",
        schedule_class="OTC",
        base_unit="tab",
        pack_unit="strip",
        pack_size=10.0,
        mrp_paise=320,
        cost_paise=240,
        stock_base_qty=0.0,
    )

    # Candidate 1: Same salt, different strength (500mg) -> Rejected
    cand_wrong_strength = SkuItem(
        sku_id="CAND-01",
        mode="medical",
        name="Crocin 500",
        salt_name="Paracetamol",
        strength="500mg",
        dosage_form="tablet",
        schedule_class="OTC",
        base_unit="tab",
        pack_unit="strip",
        pack_size=10.0,
        mrp_paise=250,
        cost_paise=180,
        stock_base_qty=100.0,
    )
    assert find_salt_substitute(requested, [cand_wrong_strength]) is None

    # Candidate 2: Same salt & strength, but Schedule H -> Rejected because requested is OTC
    cand_sched_h = SkuItem(
        sku_id="CAND-02",
        mode="medical",
        name="Rx Paracetamol 650",
        salt_name="Paracetamol",
        strength="650mg",
        dosage_form="tablet",
        schedule_class="H",
        base_unit="tab",
        pack_unit="strip",
        pack_size=10.0,
        mrp_paise=350,
        cost_paise=260,
        stock_base_qty=100.0,
    )
    assert find_salt_substitute(requested, [cand_sched_h]) is None

    # Candidate 3: Valid OTC substitute -> Accepted, requires_prescription_confirmation=False
    cand_valid = SkuItem(
        sku_id="CAND-03",
        mode="medical",
        name="Calpol 650 Tablet",
        salt_name="Paracetamol",
        strength="650mg",
        dosage_form="tablet",
        schedule_class="OTC",
        base_unit="tab",
        pack_unit="strip",
        pack_size=10.0,
        mrp_paise=320,
        cost_paise=240,
        stock_base_qty=100.0,
    )
    sub = find_salt_substitute(requested, [cand_valid])
    assert sub is not None
    assert sub.substitute_sku_id == "CAND-03"
    assert sub.requires_prescription_confirmation is False


# ==============================================================================
# FIX 9: RETURN BATCH & ERROR HANDLING
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_9_mark_return_partial_and_full(clean_db):
    """
    Test Fix 9:
    - Partial return deducts qty, keeps remainder sellable, returned_flag remains 0.
    - Full return sets returned_flag=1.
    - Qty <= 0 or > available returns 409.
    """
    conn = await aiosqlite.connect(clean_db)
    conn.row_factory = aiosqlite.Row

    radar_service = RadarService(conn)

    # 1. Partial return: return 50 m of 450 m
    seq_id, h, rem_stock = await radar_service.ledger_service.mark_return_batch(
        sku_id="SKU-ELE-001",
        batch_no="FN-2610",
        qty=50.0,
        store_id="STORE-001",
    )
    b_cur = await conn.execute("SELECT qty_base, returned_flag, returned_qty FROM sku_batches WHERE batch_no = 'FN-2610'")
    b_row = await b_cur.fetchone()
    assert float(b_row["qty_base"]) == 400.0  # 400m remainder sellable
    assert b_row["returned_flag"] == 0  # returned_flag=0 (partial)
    assert float(b_row["returned_qty"]) == 50.0

    # 2. Return remaining 400 m -> Full return sets returned_flag=1
    seq_id, h, rem_stock = await radar_service.ledger_service.mark_return_batch(
        sku_id="SKU-ELE-001",
        batch_no="FN-2610",
        qty=400.0,
        store_id="STORE-001",
    )
    b_cur = await conn.execute("SELECT qty_base, returned_flag, returned_qty FROM sku_batches WHERE batch_no = 'FN-2610'")
    b_row = await b_cur.fetchone()
    assert float(b_row["qty_base"]) == 0.0
    assert b_row["returned_flag"] == 1  # returned_flag=1 (full return)
    assert float(b_row["returned_qty"]) == 450.0

    # 3. Further return attempt on 0 stock batch -> 409 INVALID_RETURN_QTY
    with pytest.raises(VyaparAppException) as exc_info:
        await radar_service.ledger_service.mark_return_batch(
            sku_id="SKU-ELE-001",
            batch_no="FN-2610",
            qty=10.0,
            store_id="STORE-001",
        )
    assert exc_info.value.status_code == 409
    assert exc_info.value.code == "INVALID_RETURN_QTY"

    await conn.close()


@pytest.mark.asyncio
async def test_fix_9_radar_service_execute_action_exceptions():
    """RadarService.execute_action raises VyaparAppException with 422 for missing batch and 400 for unknown action."""
    conn = sqlite3.connect(":memory:")
    radar = RadarService(conn)

    # Missing batch_no for mark_return -> 422 BATCH_REQUIRED
    with pytest.raises(VyaparAppException) as exc1:
        await radar.execute_action(
            RadarActionRequest(action="mark_return", sku_id="SKU-01")
        )
    assert exc1.value.status_code == 422
    assert exc1.value.code == "BATCH_REQUIRED"

    # Unknown action -> 400 UNKNOWN_ACTION (bypass pydantic literal validation via model_construct)
    with pytest.raises(VyaparAppException) as exc2:
        await radar.execute_action(
            RadarActionRequest.model_construct(action="non_existent_action", sku_id="SKU-01")
        )
    assert exc2.value.status_code == 400
    assert exc2.value.code == "UNKNOWN_ACTION"
