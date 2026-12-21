"""
VyaparVoice v2.0 - Hybrid Gemini/HF OCR, 3-Way GST Checksum, Circuit Breaker & Template Suite.
Covers Agent B outputs + Kirana INV-8821 SHA-256 ledger regression.
"""

from __future__ import annotations

from decimal import Decimal
import json
from pathlib import Path

import pytest

from apps.api.app.core.database import get_db_connection, init_db_schema
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.bill_block_segmenter import segment_ocr_tokens
from apps.api.app.services.bill_reconciler import (
    RawBillExtraction,
    RawBillFooter,
    RawBillItem,
    reconcile_bill,
)
from apps.api.app.services.bill_template_store import get_template, normalize_distributor_key
from apps.api.app.services.ledger_service import LedgerService, StockIntakeCommitRequest
from apps.api.app.services.ocr_providers import (
    GeminiStrictExtractor,
    HfRapidOcrExtractor,
    OcrProviderError,
    OcrRouter,
)
from apps.api.app.services.ocr_service import OcrParseRequest, OcrVisionService


def _build_singhal_agencies_marg_bill(*, row7_amount_paise: int = 585) -> RawBillExtraction:
    """
    13-row Indian wholesale Marg ERP medical invoice modeled on SINGHAL AGENCIES / C006564.
    Blank `pack` on rows 2, 3, 4, 6, 11.
    Row 7: 3 x 1.95 = 5.85 (585 paise).
    Row 8: 20 x 2.55 = 51.00 (5100 paise).
    Row 10: CALAFINE LOTION at 18% GST (9% + 9%) = 38.00 (3800 paise).
    12 rows at 5% GST (2.5% + 2.5%) sum to EXACTLY 560.95 (56095 paise).
    Sub Total = 598.95 (59895), SGST = 17.47 (1747), CGST = 17.47 (1747),
    Round-Off = +0.11 (+11), Grand Total = 634.00 (63400).
    """
    rows = [
        # (sn, name, qty, pack, rate_paise, amount_paise, sgst_pct, cgst_pct)
        (1, "AZITHRAL 500 TAB", "10", "5S", 2500, 25000, "2.5", "2.5"),
        (2, "CALPOL 650 TAB", "5", None, 1200, 6000, "2.5", "2.5"),
        (3, "DOLO 650 TAB", "4", None, 1150, 4600, "2.5", "2.5"),
        (4, "PAN 40 TAB", "2", None, 1400, 2800, "2.5", "2.5"),
        (5, "COMBIFLAM TAB", "3", "20S", 1000, 3000, "2.5", "2.5"),
        (6, "CETIRIZINE 10MG", "2", None, 1250, 2500, "2.5", "2.5"),
        (7, "ORS SACHET 4.2G", "3", "1S", 195, row7_amount_paise, "2.5", "2.5"),
        (8, "BANDAGE 5CM", "20", "1S", 255, 5100, "2.5", "2.5"),
        (9, "ALLEGRA 120MG", "1", "10S", 2100, 2100, "2.5", "2.5"),
        (10, "CALAFINE LOTION", "1", "100ML", 3800, 3800, "9", "9"),
        (11, "AMOX 250 DT", "2", None, 1050, 2100, "2.5", "2.5"),
        (12, "VOMIKIND 4MG", "1", "10S", 1510, 1510, "2.5", "2.5"),
        (13, "ZINCOWIT DROP", "1", "15ML", 800, 800, "2.5", "2.5"),
    ]

    items = [
        RawBillItem(
            sn=sn,
            sku_name=name,
            qty=Decimal(qty),
            unit="pcs",
            pack=pack,
            batch_no=f"SA-{sn:02d}",
            expiry_date="2027-10-31",
            hsn_code="3004",
            mrp_paise=rate_paise + 200,
            rate_paise=rate_paise,
            dis_pct=Decimal("0"),
            sgst_pct=Decimal(sgst),
            cgst_pct=Decimal(cgst),
            printed_amount_paise=amt,
        )
        for sn, name, qty, pack, rate_paise, amt, sgst, cgst in rows
    ]

    return RawBillExtraction(
        invoice_no="C006564",
        distributor_name="SINGHAL AGENCIES",
        invoice_date="2026-11-23",
        mode="medical",
        tax_mode="exclusive",
        items=items,
        footer=RawBillFooter(
            subtotal_paise=59895,
            total_sgst_paise=1747,
            total_cgst_paise=1747,
            round_off_paise=11,
            grand_total_paise=63400,
        ),
        column_schema=["sn", "qty", "pack", "product", "batch", "exp", "hsn", "mrp", "rate", "dis", "sgst", "cgst", "amount"],
        has_pack_col=True,
    )


# ---------------------------------------------------------------------------
# 1. Real 13-Row Marg ERP Medical Bill 3-Way GST Checksum Tests
# ---------------------------------------------------------------------------

def test_marg_erp_13_row_medical_bill_passes_3_way_gst_audit():
    extraction = _build_singhal_agencies_marg_bill()
    assert sum(it.printed_amount_paise for it in extraction.items if it.sn != 10) == 56095
    assert extraction.items[9].sku_name == "CALAFINE LOTION"
    assert extraction.items[9].printed_amount_paise == 3800
    assert [it.sn for it in extraction.items if it.pack is None] == [2, 3, 4, 6, 11]

    res = reconcile_bill(extraction)
    assert res.audit_1_passed is True
    assert res.audit_2_passed is True
    assert res.audit_3_passed is True
    assert res.reconciliation_passed is True
    assert res.round_off_paise == 11
    assert res.computed_subtotal_paise == 59895
    assert res.grand_total_paise == 63400
    assert all(item.block_status == "ok" for item in res.items)
    assert len(res.gst_slabs_summary) == 2
    slabs = {str(s.slab_pct): s.row_count for s in res.gst_slabs_summary}
    assert slabs["5.0"] == 12 or slabs.get("5") == 12
    assert slabs["18"] == 1 or slabs.get("18.0") == 1


def test_marg_erp_row7_corruption_flags_only_row7_with_suggested_fix():
    corrupted = _build_singhal_agencies_marg_bill(row7_amount_paise=535)
    res = reconcile_bill(corrupted)

    assert res.audit_1_passed is False
    assert res.audit_2_passed is False
    assert res.reconciliation_passed is False
    assert res.self_healed is True

    flagged = [item for item in res.items if item.block_status == "needs_review"]
    assert len(flagged) == 1
    row7 = flagged[0]
    assert row7.sn == 7
    assert row7.printed_amount_paise == 535
    assert row7.suggested_fix_paise == 585
    assert row7.mismatch_reason is not None
    assert "5.35" in row7.mismatch_reason
    assert "5.85" in row7.mismatch_reason


def test_spatial_slicer_preserves_blank_pack_column_without_shifting():
    tokens = [
        # Header anchor row
        [[10, 100, 40, 120], "Sn", 0.99],
        [[50, 100, 90, 120], "Qty", 0.99],
        [[100, 100, 150, 120], "Pack", 0.99],
        [[170, 100, 320, 120], "Product", 0.99],
        [[340, 100, 420, 120], "Batch", 0.99],
        [[430, 100, 490, 120], "Exp", 0.99],
        [[500, 100, 560, 120], "Rate", 0.99],
        [[570, 100, 650, 120], "Amount", 0.99],
        # Row 2 with BLANK Pack cell
        [[15, 140, 35, 160], "2", 0.99],
        [[55, 140, 80, 160], "5", 0.99],
        [[175, 140, 300, 160], "CALPOL 650 TAB", 0.99],
        [[345, 140, 410, 160], "CAL901", 0.99],
        [[435, 140, 485, 160], "10/27", 0.99],
        [[505, 140, 555, 160], "12.00", 0.99],
        [[575, 140, 640, 160], "60.00", 0.99],
    ]
    seg = segment_ocr_tokens(tokens, mode="medical")
    assert seg.has_pack_col is True
    assert len(seg.items) == 1
    assert seg.items[0]["pack"] == ""
    assert seg.items[0]["product"] == "CALPOL 650 TAB"
    assert seg.items[0]["expiry_date"] == "2027-10-31"


# ---------------------------------------------------------------------------
# 2. Failover, Circuit Breaker & hf_first Escalation Waterfall Tests
# ---------------------------------------------------------------------------

class _StubGeminiExtractor(GeminiStrictExtractor):
    def __init__(self, exc: Exception | None = None, result: RawBillExtraction | None = None):
        super().__init__(api_key="test-gemini-key")
        self.calls = 0
        self._exc = exc
        self._result = result

    async def extract(self, request):
        self.calls += 1
        if self._exc is not None:
            raise self._exc
        assert self._result is not None
        return self._result


class _StubHfExtractor(HfRapidOcrExtractor):
    def __init__(self, result: RawBillExtraction):
        super().__init__(worker_url="https://hf-space.example/ocr")
        self.calls = 0
        self._result = result

    async def extract(self, request, saved_anchors=None):
        self.calls += 1
        return self._result


@pytest.mark.asyncio
async def test_circuit_breaker_opens_after_3_gemini_failures_and_routes_directly_to_hf(monkeypatch):
    monkeypatch.setenv("OCR_PRIORITY", "gemini_first")
    clean_bill = _build_singhal_agencies_marg_bill()
    gemini = _StubGeminiExtractor(
        exc=OcrProviderError("Gemini rate limited", status_code=429, reason="rate_limited")
    )
    hf = _StubHfExtractor(result=clean_bill)
    router = OcrRouter(gemini_extractor=gemini, hf_extractor=hf, failure_threshold=3, circuit_open_seconds=900.0)
    req = OcrParseRequest(mode="medical", image_b64="ZmFrZQ==")

    # Calls 1, 2, 3 hit Gemini, fail 429, and fall back to HF
    for i in range(3):
        res = await router.route(req)
        assert res.engine_mode == "hf_rapidocr_fallback"
        assert res.reconciliation is not None and res.reconciliation.reconciliation_passed is True
        assert gemini.calls == i + 1
        assert hf.calls == i + 1

    assert router.is_gemini_circuit_open() is True

    # Call 4 MUST bypass Gemini completely and route directly to HF
    res4 = await router.route(req)
    assert res4.engine_mode == "hf_rapidocr_fallback"
    assert gemini.calls == 3, "Circuit breaker open: Gemini must not be called on 4th request"
    assert hf.calls == 4


@pytest.mark.asyncio
async def test_hf_first_escalates_to_gemini_when_reconciliation_fails(monkeypatch):
    monkeypatch.setenv("OCR_PRIORITY", "hf_first")
    bad_hf_bill = _build_singhal_agencies_marg_bill(row7_amount_paise=535)
    clean_gemini_bill = _build_singhal_agencies_marg_bill(row7_amount_paise=585)

    hf = _StubHfExtractor(result=bad_hf_bill)
    gemini = _StubGeminiExtractor(result=clean_gemini_bill)
    router = OcrRouter(gemini_extractor=gemini, hf_extractor=hf)
    req = OcrParseRequest(mode="medical", image_b64="ZmFrZQ==")

    res = await router.route(req)
    assert hf.calls == 1
    assert gemini.calls == 1
    assert res.engine_mode == "gemini_vision"
    assert res.reconciliation is not None and res.reconciliation.reconciliation_passed is True


# ---------------------------------------------------------------------------
# 3. SQLite WAL Distributor Template Persistence
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_distributor_template_persists_in_sqlite_wal_and_hits_on_second_scan(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setenv("OCR_PRIORITY", "gemini_first")
    db_file = str(tmp_path / "template_wal_test.db")
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
        clean_bill = _build_singhal_agencies_marg_bill()
        gemini = _StubGeminiExtractor(result=clean_bill)
        hf = _StubHfExtractor(result=clean_bill)
        service = OcrVisionService(router=OcrRouter(gemini_extractor=gemini, hf_extractor=hf))

        req = OcrParseRequest(mode="medical", image_b64="ZmFrZQ==")

        # First scan: template_hit is False, persists "singhal_agencies"
        first = await service.parse_bill(req, db=conn)
        assert first.engine_mode == "gemini_vision"
        assert first.template_hit is False
        assert first.reconciliation_passed is True

        saved = await get_template(conn, "SINGHAL AGENCIES")
        assert saved is not None
        assert saved["distributor_key"] == normalize_distributor_key("SINGHAL AGENCIES") == "singhal_agencies"
        assert saved["has_pack_col"] is True

        # Second scan: template_hit is True
        second = await service.parse_bill(req, db=conn)
        assert second.template_hit is True
    finally:
        await conn.close()


# ---------------------------------------------------------------------------
# 4. Demo Regression: Kirana INV-8821 Voice Edit & SHA-256 Ledger Commit
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_kirana_inv8821_voice_edit_and_sha256_ledger_commit(tmp_path: Path):
    db_file = str(tmp_path / "inv8821_regression.db")
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
        await conn.close()
        seed_database(db_file)
    finally:
        pass

    service = OcrVisionService()
    draft = await service.parse_bill(
        OcrParseRequest(
            mode="kirana",
            demo_bill_id="INV-8821",
            voice_correction="Parle-G 10 peti nahi, 8 peti aaya hai",
        )
    )
    assert draft.invoice_no == "INV-8821"
    assert draft.delta_paise == -48000
    assert draft.total_paise == 504000
    assert draft.voice_note is not None and "8 Peti" in draft.voice_note

    conn = await get_db_connection(db_file)
    try:
        ledger = LedgerService(conn)
        commit_req = StockIntakeCommitRequest(
            source="ocr",
            mode="kirana",
            invoice_no=draft.invoice_no,
            distributor_name=draft.distributor_name,
            items=[
                {
                    "sku_id": it.sku_id,
                    "sku_name": it.sku_name,
                    "qty": it.qty,
                    "unit": it.unit,
                    "pack_unit": it.pack_unit or it.unit,
                    "batch_no": it.batch_no or "BAT-IN",
                    "expiry_date": it.expiry_date or "2027-12-31",
                    "mrp_paise": it.rate_paise,
                }
                for it in draft.items
            ],
        )
        res = await ledger.commit_stock_intake(commit_req, store_id="STORE-001")
        assert res.ledger_seq_id > 0
        assert len(res.event_hash) == 64

        audit = await ledger.verify_hash_chain(store_id="STORE-001")
        assert audit.chain_valid is True
        assert audit.checked_count >= 1
    finally:
        await conn.close()


@pytest.mark.asyncio
async def test_commit_real_scanned_bill_auto_upserts_unseen_skus_and_preserves_hash_chain(
    tmp_path: Path, monkeypatch
):
    """
    Regression test for Issue 1:
    Commit a real scanned medical bill containing brand-new unseen products
    (ITRACHEM 200 CAP, CALAFINE LOTION) with sku_id=None and blank pack via
    POST /api/v1/stock/intake/commit. Verifies:
      - HTTP 200 (no 422 SKU_CREATION_FAILED or SQLite database is locked)
      - Deterministic SKU creation in `skus` (mode, name, pack/unit, MRP, GST, HSN)
      - Batch insertion in `sku_batches`
      - Template persistence via shared DB connection
      - Valid SHA-256 `ledger_events` hash chain
    """
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "real_ocr_auto_upsert.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)

    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    payload = {
        "source": "ocr",
        "mode": "medical",
        "invoice_no": "REAL-MED-9012",
        "distributor_name": "SINGHAL AGENCIES",
        "items": [
            {
                "sku_id": None,
                "sku_name": "ITRACHEM 200 CAP",
                "qty": 3,
                "unit": "strip",
                "pack": "",
                "batch_no": "ITR-2601",
                "expiry_date": "2027-11-30",
                "hsn_code": "3004",
                "gst_rate_bps": 1200,
                "mrp_paise": 28500,
            },
            {
                "sku_id": None,
                "sku_name": "CALAFINE LOTION",
                "qty": 2,
                "unit": "pcs",
                "pack": "",
                "batch_no": "CLF-2602",
                "expiry_date": "",
                "hsn_code": "3304",
                "gst_rate_bps": 1800,
                "rate_paise": 14500,
            },
        ],
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/v1/stock/intake/commit", json=payload)

    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["committed_count"] == 2
    assert data["ledger_seq_id"] > 0
    assert len(data["event_hash"]) == 64
    assert len(data["updated_sku_ids"]) == 2
    assert data["radar_refreshed"] is True

    # Verify SKUs, batches, template, and hash chain in SQLite
    sync_conn = sqlite3.connect(db_file)
    sync_conn.row_factory = sqlite3.Row
    try:
        rows = sync_conn.execute(
            "SELECT id, mode, name, base_unit, pack_unit, mrp_paise, gst_rate_bps, hsn_code, stock_base_qty "
            "FROM skus WHERE name IN ('ITRACHEM 200 CAP', 'CALAFINE LOTION')"
        ).fetchall()
        by_name = {r["name"]: dict(r) for r in rows}
        assert set(by_name.keys()) == {"ITRACHEM 200 CAP", "CALAFINE LOTION"}

        itra = by_name["ITRACHEM 200 CAP"]
        assert itra["mode"] == "medical"
        assert itra["base_unit"] == "tab"
        assert itra["pack_unit"] == "strip"
        assert itra["mrp_paise"] == 28500
        assert itra["gst_rate_bps"] == 1200
        assert itra["hsn_code"] == "3004"
        assert itra["stock_base_qty"] == 3.0

        cala = by_name["CALAFINE LOTION"]
        assert cala["mode"] == "medical"
        assert cala["base_unit"] == "pcs"
        assert cala["pack_unit"] == "pcs"
        assert cala["mrp_paise"] == 14500
        assert cala["gst_rate_bps"] == 1800
        assert cala["hsn_code"] == "3304"
        assert cala["stock_base_qty"] == 2.0

        batches = sync_conn.execute(
            "SELECT sku_id, batch_no, qty_base FROM sku_batches WHERE batch_no IN ('ITR-2601', 'CLF-2602')"
        ).fetchall()
        assert len(batches) == 2

        tpl = sync_conn.execute(
            "SELECT distributor_key, mode FROM bill_templates WHERE distributor_key = ?",
            (normalize_distributor_key("SINGHAL AGENCIES"),),
        ).fetchone()
        assert tpl is not None
        assert tpl["mode"] == "medical"
    finally:
        sync_conn.close()

    # Verify cryptographic SHA-256 ledger chain integrity
    verify_conn = await get_db_connection(db_file)
    try:
        audit = await LedgerService(verify_conn).verify_hash_chain(store_id="STORE-001")
        assert audit.chain_valid is True
        assert audit.checked_count >= 1
    finally:
        await verify_conn.close()


# ---------------------------------------------------------------------------
# 5. Reference Bill (SINGHAL AGENCIES / C006564 / 19-12-2026) MRP vs Cost Tests
# ---------------------------------------------------------------------------

def _singhal_reference_gemini_json() -> dict:
    """Verbatim Gemini JSON matching the uploaded SINGHAL AGENCIES invoice image."""
    return {
        "invoice_no": "C006564",
        "distributor_name": "SINGHAL AGENCIES",
        "buyer_name": "M/s OM MEDICAL AND GENERAL STORE.",
        "gstin": "08AWJPG0868P1ZW",
        "invoice_date": "19-12-2026",
        "due_date": "19-12-2026",
        "payment_mode": "CASH",
        "tax_mode": "exclusive",
        "items": [
            {"sn": 1, "qty": "1", "unit": "pcs", "pack": "10CAP", "sku_name": "ITRACHEM 200 CAP", "batch_no": "SPA260573", "expiry_date": "1/28", "hsn_code": "3004", "mrp": "236.25", "rate": "58.00", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "58.00"},
            {"sn": 2, "qty": "1", "unit": "pcs", "pack": None, "sku_name": "ITRACIP 200TAB 10*", "batch_no": "26S3GCA057", "expiry_date": "1/28", "hsn_code": "3004", "mrp": "236.25", "rate": "97.00", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "97.00"},
            {"sn": 3, "qty": "10", "unit": "pcs", "pack": None, "sku_name": "DICLORAN-A TAB", "batch_no": "YTAD26008", "expiry_date": "6/29", "hsn_code": "3004", "mrp": "83.90", "rate": "8.70", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "87.00"},
            {"sn": 4, "qty": "3", "unit": "pcs", "pack": None, "sku_name": "SOREGEL 10GM.", "batch_no": "C726006", "expiry_date": "6/28", "hsn_code": "3004", "mrp": "70.31", "rate": "13.50", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "40.50"},
            {"sn": 5, "qty": "2", "unit": "pcs", "pack": "10 GM", "sku_name": "ORASORE GEL 10GM.", "batch_no": "ORE-1170", "expiry_date": "7/28", "hsn_code": "3004", "mrp": "79.69", "rate": "36.90", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "73.80"},
            {"sn": 6, "qty": "2", "unit": "pcs", "pack": None, "sku_name": "ORS PROLYTE OREN.LIQ", "batch_no": "FPO260937", "expiry_date": "2/28", "hsn_code": "3004", "mrp": "32.04", "rate": "14.90", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "29.80"},
            {"sn": 7, "qty": "3", "unit": "pcs", "pack": "10ML", "sku_name": "STERILE WATER FOR INJ 10ML", "batch_no": "WD25K004", "expiry_date": "10/29", "hsn_code": "3004", "mrp": "2.57", "rate": "1.95", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "5.85"},
            {"sn": 8, "qty": "20", "unit": "pcs", "pack": "1 PCS", "sku_name": "ONEPRICK 5ML", "batch_no": "3RD26110", "expiry_date": "8/31", "hsn_code": "9018", "mrp": "35.00", "rate": "2.55", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "51.00"},
            {"sn": 9, "qty": "1", "unit": "pcs", "pack": "100 ML", "sku_name": "NS (BIOS)100ML", "batch_no": "CNSA6180", "expiry_date": "9/28", "hsn_code": "3004", "mrp": "21.15", "rate": "10.50", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "10.50"},
            {"sn": 10, "qty": "1", "unit": "pcs", "pack": "100ML", "sku_name": "CALAFINE LOTION", "batch_no": "4539", "expiry_date": "9/28", "hsn_code": "3004", "mrp": "170.00", "rate": "38.00", "dis_pct": "0.00", "sgst_pct": "9.00", "cgst_pct": "9.00", "printed_amount": "38.00"},
            {"sn": 11, "qty": "5", "unit": "pcs", "pack": None, "sku_name": "ONEPRICK SYN. 10ML", "batch_no": "3RE26116", "expiry_date": "9/31", "hsn_code": "9018", "mrp": "64.00", "rate": "3.60", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "18.00"},
            {"sn": 12, "qty": "3", "unit": "pcs", "pack": "60 ML", "sku_name": "C-ZEN PLUS SYP", "batch_no": "NZC-041", "expiry_date": "6/28", "hsn_code": "3004", "mrp": "70.00", "rate": "13.50", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "40.50"},
            {"sn": 13, "qty": "2", "unit": "pcs", "pack": "15 GM", "sku_name": "CLOFRESH OT CREAM <Lot>", "batch_no": "EB199", "expiry_date": "1/28", "hsn_code": "3004", "mrp": "95.00", "rate": "24.50", "dis_pct": "0.00", "sgst_pct": "2.50", "cgst_pct": "2.50", "printed_amount": "49.00"},
        ],
        "footer": {
            "subtotal": "598.95",
            "total_sgst": "17.47",
            "total_cgst": "17.47",
            "total_igst": "0.00",
            "total_gst": "34.94",
            "round_off": "0.11",
            "grand_total": "634.00",
        },
    }


def test_singhal_reference_bill_separates_mrp_cost_and_consumer_profit():
    from apps.api.app.services.ocr_providers import _build_raw_extraction_from_dict

    raw = _build_raw_extraction_from_dict(_singhal_reference_gemini_json(), mode="medical")
    assert raw.gstin == "08AWJPG0868P1ZW"
    assert raw.buyer_name == "M/s OM MEDICAL AND GENERAL STORE."
    assert raw.invoice_date == "2026-12-19"
    assert raw.payment_mode == "CASH"
    assert raw.items[0].expiry_date == "2028-01-31"
    assert raw.items[1].pack is None

    rec = reconcile_bill(raw)
    assert rec.reconciliation_passed is True
    assert rec.computed_subtotal_paise == 59895
    assert rec.grand_total_paise == 63400
    assert rec.round_off_paise == 11
    assert rec.wholesale_cost_total_paise == 59895
    assert rec.total_mrp_value_paise == 336475
    assert rec.expected_profit_paise == 276580

    by_name = {it.sku_name: it for it in rec.items}
    itra = by_name["ITRACHEM 200 CAP"]
    assert itra.mrp_paise == 23625
    assert itra.rate_paise == 5800
    assert itra.cost_paise == 5800
    assert itra.profit_paise == 17825
    assert itra.margin_pct == Decimal("75.4")

    cala = by_name["CALAFINE LOTION"]
    assert cala.mrp_paise == 17000
    assert cala.cost_paise == 3800
    assert cala.profit_paise == 13200
    assert cala.gst_rate_bps == 1800

    oneprick = by_name["ONEPRICK 5ML"]
    assert oneprick.mrp_paise == 3500
    assert oneprick.cost_paise == 255
    assert oneprick.profit_paise == 3245


def test_reconciler_unswaps_mrp_and_rate_when_gemini_swaps_columns():
    extraction = RawBillExtraction(
        invoice_no="C006564",
        distributor_name="SINGHAL AGENCIES",
        invoice_date="2026-12-19",
        mode="medical",
        tax_mode="exclusive",
        items=[
            RawBillItem(
                sn=1,
                sku_name="ITRACHEM 200 CAP",
                qty=Decimal("1"),
                unit="pcs",
                pack="10CAP",
                batch_no="SPA260573",
                expiry_date="2028-01-31",
                hsn_code="3004",
                # Intentionally swapped: wholesale rate in mrp, consumer MRP in rate
                mrp_paise=5800,
                rate_paise=23625,
                dis_pct=Decimal("0"),
                sgst_pct=Decimal("2.5"),
                cgst_pct=Decimal("2.5"),
                printed_amount_paise=5800,
            ),
        ],
        footer=RawBillFooter(
            subtotal_paise=5800,
            total_sgst_paise=145,
            total_cgst_paise=145,
            round_off_paise=0,
            grand_total_paise=6090,
        ),
    )

    rec = reconcile_bill(extraction)
    assert rec.audit_1_passed is True
    assert rec.reconciliation_passed is True
    item = rec.items[0]
    assert item.mrp_paise == 23625
    assert item.rate_paise == 5800
    assert item.cost_paise == 5800
    assert item.profit_paise == 17825
    assert any("swapped MRP/Rate" in msg for msg in rec.issues)


@pytest.mark.asyncio
async def test_checkout_charges_consumer_mrp_and_computes_profit_against_wholesale_cost(
    tmp_path: Path, monkeypatch
):
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "mrp_checkout_profit.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)

    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    # First commit a bill where ITRACHEM 200 CAP is poisoned with discounted rate as MRP
    sync_conn = sqlite3.connect(db_file)
    try:
        sync_conn.execute(
            """
            INSERT INTO skus (
                id, store_id, mode, name, hinglish_aliases_json, schedule_class,
                base_unit, pack_unit, pack_size, mrp_paise, price_basis_qty, cost_paise,
                gst_rate_bps, warranty_months, reorder_level, velocity_score, stock_base_qty, is_perishable
            ) VALUES (
                'SKU-POISON-ITRA', 'STORE-001', 'medical', 'ITRACHEM 200 CAP', '["itrachem 200 cap"]',
                'NONE', 'pcs', 'pcs', 1.0, 5800, 1, 4640, 500, 0, 5.0, 50, 0.0, 0
            )
            """
        )
        sync_conn.commit()
    finally:
        sync_conn.close()

    intake_payload = {
        "source": "ocr",
        "mode": "medical",
        "invoice_no": "C006564",
        "distributor_name": "SINGHAL AGENCIES",
        "items": [
            {
                "sku_id": None,
                "sku_name": "ITRACHEM 200 CAP",
                "qty": 2,
                "unit": "pcs",
                "pack": "10CAP",
                "batch_no": "SPA260573",
                "expiry_date": "2028-01-31",
                "hsn_code": "3004",
                "gst_rate_bps": 500,
                "mrp_paise": 23625,
                "rate_paise": 5800,
                "cost_paise": 5800,
                "dis_pct": 0,
            },
            {
                "sku_id": None,
                "sku_name": "CALAFINE LOTION",
                "qty": 2,
                "unit": "pcs",
                "pack": "100ML",
                "batch_no": "4539",
                "expiry_date": "2028-09-30",
                "hsn_code": "3004",
                "gst_rate_bps": 1800,
                "mrp_paise": 17000,
                "rate_paise": 3800,
                "dis_pct": 10,  # 10% shop-owner discount -> net cost 3420 paise
            },
        ],
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        commit_resp = await client.post("/api/v1/stock/intake/commit", json=intake_payload)
        assert commit_resp.status_code == 200, commit_resp.text
        updated_ids = commit_resp.json()["updated_sku_ids"]
        itra_id, cala_id = updated_ids[0], updated_ids[1]

        # Checkout 1 ITRACHEM 200 CAP + 1 CALAFINE LOTION
        checkout_resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [
                    {"sku_id": itra_id, "qty": 1, "unit": "strip"},
                    {"sku_id": cala_id, "qty": 1, "unit": "pcs"},
                ],
            },
        )
        assert checkout_resp.status_code == 200, checkout_resp.text
        receipt = checkout_resp.json()

    # Consumer MUST be charged MRP (23625 + 17000 = 40625), NOT discounted wholesale (5800 + 3420 = 9220)
    assert receipt["total_paise"] == 40625
    assert receipt["total_cost_paise"] == 9220
    assert receipt["total_profit_paise"] == 31405

    items_by_name = {it["sku_name"]: it for it in receipt["items"]}
    assert items_by_name["ITRACHEM 200 CAP"]["mrp_paise"] == 23625
    assert items_by_name["ITRACHEM 200 CAP"]["unit_price_paise"] == 2363
    assert items_by_name["ITRACHEM 200 CAP"]["line_total_paise"] == 23625
    assert items_by_name["ITRACHEM 200 CAP"]["cost_paise"] == 5800
    assert items_by_name["ITRACHEM 200 CAP"]["profit_paise"] == 17825

    assert items_by_name["CALAFINE LOTION"]["mrp_paise"] == 17000
    assert items_by_name["CALAFINE LOTION"]["unit_price_paise"] == 17000
    assert items_by_name["CALAFINE LOTION"]["cost_paise"] == 3420
    assert items_by_name["CALAFINE LOTION"]["profit_paise"] == 13580

    verify_conn = await get_db_connection(db_file)
    try:
        audit = await LedgerService(verify_conn).verify_hash_chain(store_id="STORE-001")
        assert audit.chain_valid is True
    finally:
        await verify_conn.close()


def test_parse_medicine_pack_and_strength_separates_200mg_from_10cap_pack():
    from apps.api.app.services.ocr_service import parse_medicine_pack_and_strength

    # ITRACHEM 200 CAP (Pack: 10CAP) -> 200mg strength, 10 caps/strip
    itra = parse_medicine_pack_and_strength("ITRACHEM 200 CAP", "10CAP", "pcs", mode="medical")
    assert itra["strength"] == "200mg"
    assert itra["dosage_form"] == "capsule"
    assert itra["unit"] == "strip"
    assert itra["base_unit"] == "tab"
    assert itra["pack_unit"] == "strip"
    assert itra["pack_size"] == 10.0
    assert itra["price_basis_qty"] == 10

    # ITRACIP 200TAB 10* (blank Pack) -> 200mg strength, 10 tabs/strip from '10*'
    itracip = parse_medicine_pack_and_strength("ITRACIP 200TAB 10*", None, "pcs", mode="medical")
    assert itracip["strength"] == "200mg"
    assert itracip["dosage_form"] == "tablet"
    assert itracip["pack_size"] == 10.0
    assert itracip["price_basis_qty"] == 10
    assert itracip["pack_unit"] == "strip"

    # CALAFINE LOTION (Pack: 100ML) -> 1 sellable bottle, NOT numeric pack_unit '100'
    cala = parse_medicine_pack_and_strength("CALAFINE LOTION", "100ML", "pcs", mode="medical")
    assert cala["pack_unit"] == "pcs"
    assert cala["base_unit"] == "pcs"
    assert cala["pack_size"] == 1.0
    assert cala["price_basis_qty"] == 1
    assert cala["strength"] == "100ml"
    assert cala["dosage_form"] == "lotion"

    # C-ZEN PLUS SYP (Pack: 60 ML) -> 1 bottle, strength 60ml
    syp = parse_medicine_pack_and_strength("C-ZEN PLUS SYP", "60 ML", "pcs", mode="medical")
    assert syp["pack_unit"] == "pcs"
    assert syp["pack_size"] == 1.0
    assert syp["strength"] == "60ml"
    assert syp["dosage_form"] == "syrup"


@pytest.mark.asyncio
async def test_ocr_failure_raises_error_instead_of_hardcoded_mahalaxmi_fallback():
    from apps.api.app.core.errors import VyaparAppException

    class _FailingGemini(GeminiStrictExtractor):
        def is_configured(self) -> bool:
            return True

        async def extract(self, request):
            raise OcrProviderError("Gemini quota exhausted", status_code=429, reason="rate_limited")

    service = OcrVisionService(router=OcrRouter(gemini_extractor=_FailingGemini()))
    with pytest.raises(VyaparAppException) as exc_info:
        await service.parse_bill(OcrParseRequest(mode="medical", image_b64="ZmFrZQ=="))
    assert exc_info.value.code == "OCR_EXTRACTION_FAILED"
    assert exc_info.value.status_code == 503
    assert "Gemini quota exhausted" in exc_info.value.message


@pytest.mark.asyncio
async def test_strip_pack_stock_and_loose_capsule_vs_strip_checkout(tmp_path: Path, monkeypatch):
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "strip_pack_checkout.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        commit_resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "C006564",
                "distributor_name": "SINGHAL AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "ITRACHEM 200 CAP",
                        "qty": 2,
                        "unit": "strip",
                        "pack": "10CAP",
                        "batch_no": "SPA260573",
                        "expiry_date": "2028-01-31",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 23625,
                        "cost_paise": 5800,
                        "rate_paise": 5800,
                    }
                ],
            },
        )
        assert commit_resp.status_code == 200, commit_resp.text
        itra_id = commit_resp.json()["updated_sku_ids"][0]

        # Checkout 1 full strip (10 caps) -> Rs 236.25 MRP, Rs 58.00 cost, Rs 178.25 profit
        strip_resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": itra_id, "qty": 1, "unit": "strip"}],
            },
        )
        assert strip_resp.status_code == 200, strip_resp.text
        strip_rec = strip_resp.json()
        assert strip_rec["total_paise"] == 23625
        assert strip_rec["total_cost_paise"] == 5800
        assert strip_rec["total_profit_paise"] == 17825

        # Checkout 1 loose capsule (1 tab) -> Rs 23.63 MRP (2363p), Rs 5.80 cost (580p)
        cap_resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": itra_id, "qty": 1, "unit": "tab"}],
            },
        )
        assert cap_resp.status_code == 200, cap_resp.text
        cap_rec = cap_resp.json()
        assert cap_rec["total_paise"] == 2363
        assert cap_rec["total_cost_paise"] == 580
        assert cap_rec["total_profit_paise"] == 1783

    sync_conn = sqlite3.connect(db_file)
    sync_conn.row_factory = sqlite3.Row
    try:
        row = sync_conn.execute(
            "SELECT base_unit, pack_unit, pack_size, price_basis_qty, strength, stock_base_qty "
            "FROM skus WHERE id = ?",
            (itra_id,),
        ).fetchone()
        assert row["base_unit"] == "tab"
        assert row["pack_unit"] == "strip"
        assert row["pack_size"] == 10.0
        assert row["price_basis_qty"] == 10
        assert row["strength"] == "200mg"
        assert row["stock_base_qty"] == 9.0  # 20 - 10 - 1
    finally:
        sync_conn.close()


@pytest.mark.asyncio
async def test_ocr_auto_detects_medical_bill_even_when_requested_as_kirana():
    from decimal import Decimal
    from apps.api.app.services.bill_reconciler import RawBillExtraction, RawBillFooter, RawBillItem
    from apps.api.app.services.ocr_service import infer_bill_mode

    class _MockSinghalGemini(GeminiStrictExtractor):
        def is_configured(self) -> bool:
            return True

        async def extract(self, request):
            return RawBillExtraction(
                invoice_no="C006564",
                distributor_name="SINGHAL AGENCIES",
                buyer_name="M/s OM MEDICAL AND GENERAL STORE.",
                gstin="08AWJPG0868P1ZW",
                invoice_date="2026-12-19",
                tax_mode="exclusive",
                has_pack_col=True,
                items=[
                    RawBillItem(
                        sku_name="ITRACHEM 200 CAP",
                        qty=Decimal("1"),
                        unit="pcs",
                        pack="10CAP",
                        batch_no="SPA260573",
                        expiry_date="1/28",
                        hsn_code="3004",
                        mrp_paise=23625,
                        rate_paise=5800,
                        dis_pct=Decimal("0"),
                        sgst_pct=Decimal("2.5"),
                        cgst_pct=Decimal("2.5"),
                        printed_amount_paise=5800,
                    ),
                    RawBillItem(
                        sku_name="CALAFINE LOTION",
                        qty=Decimal("1"),
                        unit="pcs",
                        pack="100ML",
                        batch_no="4539",
                        expiry_date="9/28",
                        hsn_code="3004",
                        mrp_paise=17000,
                        rate_paise=3800,
                        dis_pct=Decimal("0"),
                        sgst_pct=Decimal("9"),
                        cgst_pct=Decimal("9"),
                        printed_amount_paise=3800,
                    ),
                ],
                footer=RawBillFooter(
                    subtotal_paise=9600,
                    total_sgst_paise=487,
                    total_cgst_paise=487,
                    round_off_paise=0,
                    grand_total_paise=10574,
                ),
            )

    service = OcrVisionService(router=OcrRouter(gemini_extractor=_MockSinghalGemini()))
    draft = await service.parse_bill(OcrParseRequest(mode="kirana", image_b64="ZmFrZQ=="))
    assert draft.mode == "medical"
    itra = draft.items[0]
    assert itra.sku_name == "ITRACHEM 200 CAP"
    assert itra.base_unit == "tab"
    assert itra.pack_unit == "strip"
    assert itra.pack_size == 10.0
    assert itra.price_basis_qty == 10
    assert itra.strength == "200mg"
    assert itra.dosage_form == "capsule"

    # Also verify electrical & kirana detection
    elec_mock = RawBillExtraction(
        invoice_no="EL-1",
        distributor_name="Jaipur Electrical Agency",
        items=[
            RawBillItem(
                sku_name="Finolex 2.5mm FR Wire",
                qty=Decimal("1"),
                hsn_code="8544",
                mrp_paise=180000,
                rate_paise=150000,
                printed_amount_paise=150000,
            ),
            RawBillItem(
                sku_name="Havells MCB 16A",
                qty=Decimal("2"),
                hsn_code="8536",
                mrp_paise=19500,
                rate_paise=15000,
                printed_amount_paise=30000,
            ),
        ],
    )
    assert infer_bill_mode(elec_mock, fallback_mode="kirana") == "electrical"

    kirana_mock = RawBillExtraction(
        invoice_no="KIR-1",
        distributor_name="Mahalaxmi Distributors",
        items=[
            RawBillItem(
                sku_name="Parle-G 80g Biscuit",
                qty=Decimal("10"),
                hsn_code="1905",
                mrp_paise=1000,
                rate_paise=800,
                printed_amount_paise=8000,
            ),
            RawBillItem(
                sku_name="Fortune Sarso Tel 1L",
                qty=Decimal("2"),
                hsn_code="1514",
                mrp_paise=18000,
                rate_paise=15000,
                printed_amount_paise=30000,
            ),
        ],
    )
    assert infer_bill_mode(kirana_mock, fallback_mode="medical") == "kirana"


@pytest.mark.asyncio
async def test_ocr_commit_still_parses_10cap_strip_for_pharma_hsn_under_kirana_mode(
    tmp_path: Path, monkeypatch
):
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "pharma_in_kirana.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        commit_resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "kirana",
                "invoice_no": "C006564",
                "distributor_name": "SINGHAL AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "ITRACHEM 200 CAP",
                        "qty": 1,
                        "unit": "pcs",
                        "pack": "10CAP",
                        "batch_no": "SPA260573",
                        "expiry_date": "2028-01-31",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 23625,
                        "cost_paise": 5800,
                        "rate_paise": 5800,
                    }
                ],
            },
        )
        assert commit_resp.status_code == 200, commit_resp.text
        itra_id = commit_resp.json()["updated_sku_ids"][0]

    sync_conn = sqlite3.connect(db_file)
    sync_conn.row_factory = sqlite3.Row
    try:
        row = sync_conn.execute(
            "SELECT base_unit, pack_unit, pack_size, price_basis_qty, strength, stock_base_qty "
            "FROM skus WHERE id = ?",
            (itra_id,),
        ).fetchone()
        assert row["base_unit"] == "tab"
        assert row["pack_unit"] == "strip"
        assert row["pack_size"] == 10.0
        assert row["price_basis_qty"] == 10
        assert row["strength"] == "200mg"
        assert row["stock_base_qty"] == 10.0
    finally:
        sync_conn.close()


def test_reconciler_diagnoses_misaligned_taxim_a_qty_3_vs_10():
    extraction = RawBillExtraction(
        invoice_no="INV-TAX-1",
        distributor_name="SINGHAL AGENCIES",
        mode="medical",
        tax_mode="exclusive",
        items=[
            RawBillItem(
                sn=4,
                row_band="R5",
                raw_row="4 | 3 | 10TAB | TAXIM-A | TX2601 | 10/28 | 3004 | 150.00 | 100.00 | 0 | 2.5 | 2.5 | 1000.00",
                sku_name="TAXIM-A",
                qty=Decimal("3"),
                unit="strip",
                pack="10TAB",
                batch_no="TX2601",
                expiry_date="2028-10-31",
                hsn_code="3004",
                mrp_paise=15000,
                rate_paise=10000,
                dis_pct=Decimal("0"),
                sgst_pct=Decimal("2.5"),
                cgst_pct=Decimal("2.5"),
                printed_amount_paise=100000,
            )
        ],
        footer=RawBillFooter(
            subtotal_paise=100000,
            total_sgst_paise=2500,
            total_cgst_paise=2500,
            round_off_paise=0,
            grand_total_paise=105000,
        ),
    )

    rec = reconcile_bill(extraction)
    assert rec.audit_1_passed is False
    assert rec.audit_2_passed is True
    row = rec.items[0]
    assert row.block_status == "needs_review"
    assert row.suggested_qty == Decimal("10")
    assert row.row_band == "R5"
    assert row.mismatch_reason is not None
    assert "Likely misaligned Qty in R5" in row.mismatch_reason
    assert "Qty 10" in row.mismatch_reason


@pytest.mark.asyncio
async def test_ocr_router_runs_targeted_verification_pass_and_fixes_taxim_a_qty():
    def _make_bill(qty_val: str) -> RawBillExtraction:
        return RawBillExtraction(
            invoice_no="INV-TAX-2",
            distributor_name="SINGHAL AGENCIES",
            mode="medical",
            tax_mode="exclusive",
            items=[
                RawBillItem(
                    sn=4,
                    row_band="R5",
                    sku_name="TAXIM-A",
                    qty=Decimal(qty_val),
                    unit="strip",
                    pack="10TAB",
                    batch_no="TX2601",
                    expiry_date="2028-10-31",
                    hsn_code="3004",
                    mrp_paise=15000,
                    rate_paise=10000,
                    dis_pct=Decimal("0"),
                    sgst_pct=Decimal("2.5"),
                    cgst_pct=Decimal("2.5"),
                    printed_amount_paise=100000,
                )
            ],
            footer=RawBillFooter(
                subtotal_paise=100000,
                total_sgst_paise=2500,
                total_cgst_paise=2500,
                round_off_paise=0,
                grand_total_paise=105000,
            ),
        )

    class _VerifyingGemini(GeminiStrictExtractor):
        def __init__(self):
            super().__init__(api_key="test-key")
            self.extract_calls = 0
            self.verify_calls = 0

        async def extract(self, request):
            self.extract_calls += 1
            return _make_bill("3")

        async def verify_misaligned_rows(self, request, extraction, reconciliation):
            self.verify_calls += 1
            assert reconciliation.items[0].suggested_qty == Decimal("10")
            return _make_bill("10")

    gem = _VerifyingGemini()
    router = OcrRouter(gemini_extractor=gem)
    res = await router.route(OcrParseRequest(mode="medical", image_b64="ZmFrZQ=="))
    assert gem.extract_calls == 1
    assert gem.verify_calls == 1
    assert res.reconciliation is not None
    assert res.reconciliation.reconciliation_passed is True
    assert res.reconciliation.items[0].qty == Decimal("10")

    # Payload check: requests MEDIA_RESOLUTION_HIGH and row-locked schema instructions
    payload = gem._build_payload(OcrParseRequest(mode="medical", image_b64="ZmFrZQ=="))
    assert payload["generationConfig"]["mediaResolution"] == "MEDIA_RESOLUTION_HIGH"
    sys_text = payload["systemInstruction"]["parts"][0]["text"]
    assert "row_band" in sys_text and "raw_row" in sys_text and "column_headers" in sys_text


@pytest.mark.asyncio
async def test_dicloran_a_blank_pack_with_explicit_10_per_strip_and_loose_capsule_checkout(
    tmp_path: Path, monkeypatch
):
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "dicloran_pack.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Insert 10 strips of DICLORAN-A TAB (blank Pack cell, user sets 10 tabs/strip)
        commit_resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "C006564",
                "distributor_name": "SINGHAL AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "DICLORAN-A TAB",
                        "qty": 10,
                        "unit": "strip",
                        "pack": "",
                        "pack_size": 10,
                        "price_basis_qty": 10,
                        "batch_no": "YTAD26008",
                        "expiry_date": "2029-06-30",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 8390,
                        "cost_paise": 870,
                        "rate_paise": 870,
                    }
                ],
            },
        )
        assert commit_resp.status_code == 200, commit_resp.text
        diclo_id = commit_resp.json()["updated_sku_ids"][0]

        # 2. Checkout 2 loose capsules -> deducts 2 of 100 (leaving 98), Rs 16.78 MRP
        r2 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": diclo_id, "qty": 2, "unit": "tab"}],
            },
        )
        assert r2.status_code == 200, r2.text
        assert r2.json()["total_paise"] == 1678
        assert r2.json()["total_cost_paise"] == 174

        # 3. Checkout 10 loose capsules -> deducts 10 (leaving 88), Rs 83.90 MRP
        r10 = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": diclo_id, "qty": 10, "unit": "tab"}],
            },
        )
        assert r10.status_code == 200, r10.text
        assert r10.json()["total_paise"] == 8390
        assert r10.json()["total_cost_paise"] == 870

        # 4. Also verify guard blocks selling loose capsules on a pack_size=1 strip SKU
        raw_strip_resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "INV-RAW-1",
                "distributor_name": "SINGHAL AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "UNPACKED TAB",
                        "qty": 5,
                        "unit": "strip",
                        "pack": "",
                        "batch_no": "UP-1",
                        "expiry_date": "2029-06-30",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 5000,
                        "cost_paise": 2000,
                        "rate_paise": 2000,
                    }
                ],
            },
        )
        assert raw_strip_resp.status_code == 200
        # Force legacy strip base_unit=strip, pack_size=1 to reproduce old DB shape
        unpacked_id = raw_strip_resp.json()["updated_sku_ids"][0]
        sc = sqlite3.connect(db_file)
        sc.execute(
            "UPDATE skus SET base_unit='strip', pack_unit='strip', pack_size=1.0, price_basis_qty=1 WHERE id=?",
            (unpacked_id,),
        )
        sc.commit()
        sc.close()

        guard_resp = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [{"sku_id": unpacked_id, "qty": 2, "unit": "tab"}],
            },
        )
        assert guard_resp.status_code == 422
        assert guard_resp.json()["error"]["code"] == "PACK_SIZE_REQUIRED"

    sc = sqlite3.connect(db_file)
    sc.row_factory = sqlite3.Row
    try:
        row = sc.execute(
            "SELECT base_unit, pack_unit, pack_size, price_basis_qty, stock_base_qty FROM skus WHERE id=?",
            (diclo_id,),
        ).fetchone()
        assert row["base_unit"] == "tab"
        assert row["pack_unit"] == "strip"
        assert row["pack_size"] == 10.0
        assert row["price_basis_qty"] == 10
        assert row["stock_base_qty"] == 88.0  # 100 - 2 - 10
    finally:
        sc.close()


@pytest.mark.asyncio
async def test_duplicate_ocr_invoice_returns_409_and_glued_gel_ns_dosage(
    tmp_path: Path, monkeypatch
):
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app
    from apps.api.app.services.ocr_service import parse_medicine_pack_and_strength

    soregel = parse_medicine_pack_and_strength("SOREGEL 10GM.", None, "pcs", mode="medical")
    assert soregel["dosage_form"] == "gel"
    assert soregel["strength"] == "10g"

    ns = parse_medicine_pack_and_strength("NS (BIOS)100ML", "100 ML", "pcs", mode="medical")
    assert ns["dosage_form"] == "liquid"
    assert ns["strength"] == "100ml"

    db_file = str(tmp_path / "dup_invoice.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    payload = {
        "source": "ocr",
        "mode": "medical",
        "invoice_no": "C006564",
        "distributor_name": "SINGHAL AGENCIES",
        "items": [
            {
                "sku_id": None,
                "sku_name": "SOREGEL 10GM.",
                "qty": 3,
                "unit": "pcs",
                "batch_no": "C726006",
                "expiry_date": "2028-06-30",
                "hsn_code": "3004",
                "gst_rate_bps": 500,
                "mrp_paise": 7031,
                "cost_paise": 1350,
                "rate_paise": 1350,
            }
        ],
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        first = await client.post("/api/v1/stock/intake/commit", json=payload)
        assert first.status_code == 200, first.text

        second = await client.post("/api/v1/stock/intake/commit", json=payload)
        assert second.status_code == 409, second.text
        assert second.json()["error"]["code"] == "DUPLICATE_INVOICE"


@pytest.mark.asyncio
async def test_auto_hindi_alias_enrichment_and_unicode_persistence(tmp_path: Path, monkeypatch):
    import sqlite3
    from unittest.mock import AsyncMock
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app
    from apps.api.app.services import alias_service

    db_file = str(tmp_path / "hindi_aliases.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    mock_batch = AsyncMock(
        return_value={
            # Will be asserted against the SKU that lacks a Hindi alias
        }
    )
    monkeypatch.setattr(alias_service, "generate_hindi_aliases_batch", mock_batch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Commit 2 SKUs: SOREGEL already has Devanagari alias; CALAFINE does NOT
        resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "INV-ALIAS-1",
                "distributor_name": "SINGHAL AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "SOREGEL 10GM.",
                        "qty": 3,
                        "unit": "pcs",
                        "batch_no": "C726006",
                        "expiry_date": "2028-06-30",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 7031,
                        "cost_paise": 1350,
                        "rate_paise": 1350,
                        "hinglish_aliases": ["soregel", "सोरजेल"],
                    },
                    {
                        "sku_id": None,
                        "sku_name": "CALAFINE LOTION",
                        "qty": 1,
                        "unit": "pcs",
                        "pack": "100ML",
                        "batch_no": "4539",
                        "expiry_date": "2028-09-30",
                        "hsn_code": "3004",
                        "gst_rate_bps": 1800,
                        "mrp_paise": 17000,
                        "cost_paise": 3800,
                        "rate_paise": 3800,
                    },
                ],
            },
        )
        assert resp.status_code == 200, resp.text
        soregel_id, calafine_id = resp.json()["updated_sku_ids"]

    # Now enrich on a fresh connection with Gemini returning Hindi alias for CALAFINE only
    batch_spy = AsyncMock(
        return_value={calafine_id: ["कैलाफाइन लोशन", "calafine", "calafine lotion"]}
    )
    monkeypatch.setattr(alias_service, "generate_hindi_aliases_batch", batch_spy)
    ec = await get_db_connection(db_file)
    try:
        result = await alias_service.enrich_missing_sku_aliases_on_conn(
            ec, store_id="STORE-001", sku_ids=[soregel_id, calafine_id], use_gemini=True
        )
        assert result["updated"] == 1
        assert result["updated_sku_ids"] == [calafine_id]
        # Verify SOREGEL (already has Hindi alias) was NOT sent to Gemini
        called_items = batch_spy.await_args.args[0]
        assert [it["sku_id"] for it in called_items] == [calafine_id]
    finally:
        await ec.close()

    sc = sqlite3.connect(db_file)
    try:
        soregel_aliases = json.loads(
            sc.execute("SELECT hinglish_aliases_json FROM skus WHERE id=?", (soregel_id,)).fetchone()[0]
        )
        calafine_aliases = json.loads(
            sc.execute("SELECT hinglish_aliases_json FROM skus WHERE id=?", (calafine_id,)).fetchone()[0]
        )
        assert "सोरजेल" in soregel_aliases
        assert "कैलाफाइन लोशन" in calafine_aliases
    finally:
        sc.close()


def test_parse_marg_multiplier_pack_formats():
    from apps.api.app.services.ocr_service import parse_medicine_pack_and_strength

    # 1*10 (Marg ERP Satguru Agencies bill: LECET TAB, INTAGESIC MR TAB)
    lecet = parse_medicine_pack_and_strength("LECET TAB", "1*10", "pcs", mode="medical")
    assert lecet["base_unit"] == "tab"
    assert lecet["pack_unit"] == "strip"
    assert lecet["pack_size"] == 10.0
    assert lecet["price_basis_qty"] == 10
    assert lecet["dosage_form"] == "tablet"

    # 10*1 reversed notation must also resolve to 10 tabs per strip
    rev = parse_medicine_pack_and_strength("LECET TAB", "10*1", "pcs", mode="medical")
    assert rev["pack_size"] == 10.0
    assert rev["price_basis_qty"] == 10
    assert rev["base_unit"] == "tab"

    # 1x15 / 10*10 notations
    fifteen = parse_medicine_pack_and_strength("PANTOCID TAB", "1x15", "pcs", mode="medical")
    assert fifteen["pack_size"] == 15.0
    box = parse_medicine_pack_and_strength("PARA 500 TAB", "10*10", "pcs", mode="medical")
    assert box["pack_size"] == 100.0

    # 1*30ML and Marg truncated 1*100M must become volume strengths, NOT strip counts
    dooclav = parse_medicine_pack_and_strength("DOO-CLAV D/S WFI", "1*30ML", "pcs", mode="medical")
    assert dooclav["base_unit"] == "pcs"
    assert dooclav["pack_size"] == 1.0
    assert dooclav["strength"] == "30ml"
    assert dooclav["dosage_form"] == "syrup"

    hairoil = parse_medicine_pack_and_strength("HAIRFLY HAIR OIL", "1*100M", "pcs", mode="medical")
    assert hairoil["base_unit"] == "pcs"
    assert hairoil["pack_size"] == 1.0
    assert hairoil["strength"] == "100ml"
    assert hairoil["dosage_form"] == "oil"

    drops = parse_medicine_pack_and_strength("ZUKAMIN PLUS DRP", "15ML", "pcs", mode="medical")
    assert drops["strength"] == "15ml"
    assert drops["dosage_form"] == "drops"

    # 1*1 single sachet/vial stays pack_size=1
    single = parse_medicine_pack_and_strength("MONOcef 1G INJ", "1*1", "pcs", mode="medical")
    assert single["pack_size"] == 1.0
    assert single["dosage_form"] == "injection"


@pytest.mark.asyncio
async def test_satguru_1x10_commit_perishable_and_loose_tab_guard(tmp_path: Path, monkeypatch):
    import sqlite3
    from httpx import ASGITransport, AsyncClient
    from apps.api.app.core import config
    from apps.api.app.main import app

    db_file = str(tmp_path / "satguru_test.db")
    monkeypatch.setattr(config.settings, "SQLITE_DB_PATH", db_file)
    conn = await get_db_connection(db_file)
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()
    seed_database(db_file)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Commit fresh Satguru bill with 1*10 pack -> 5 strips = 50 tabs, MRP 84.84/strip = 8.48/tab
        resp = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "A003134",
                "distributor_name": "SATGURU AGENCIES",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "LECET TAB",
                        "qty": 5,
                        "unit": "strip",
                        "pack": "1*10",
                        "batch_no": "SPA252991",
                        "expiry_date": "2027-11-30",
                        "hsn_code": "300420",
                        "gst_rate_bps": 500,
                        "mrp_paise": 8484,
                        "cost_paise": 500,
                        "rate_paise": 500,
                    }
                ],
            },
        )
        assert resp.status_code == 200, resp.text
        lecet_id = resp.json()["updated_sku_ids"][0]

        # Sell 2 loose tablets -> deducts 2 from 50 (48 left), total = round(8484 * 2 / 10) = 1697 paise
        co = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "track": "gst_pakka",
                "payment_mode": "cash",
                "items": [{"sku_id": lecet_id, "qty": 2, "unit": "tab"}],
            },
        )
        assert co.status_code == 200, co.text
        assert co.json()["subtotal_paise"] + co.json()["gst_paise"] == co.json()["total_paise"]

        # Now simulate legacy broken row (base_unit='tab', pack_unit='strip', pack_size=1.0)
        conn2 = await get_db_connection(db_file)
        try:
            await conn2.execute(
                "UPDATE skus SET pack_size = 1.0, price_basis_qty = 1, stock_base_qty = 5.0 WHERE id = ?",
                (lecet_id,),
            )
            await conn2.commit()
        finally:
            await conn2.close()

        blocked = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "medical",
                "track": "gst_pakka",
                "payment_mode": "cash",
                "items": [{"sku_id": lecet_id, "qty": 1, "unit": "tab"}],
            },
        )
        assert blocked.status_code == 422, blocked.text
        assert "PACK_SIZE_REQUIRED" in blocked.text

        # Re-scanning with 1*10 upgrades stock from 5 -> 50 (+ 10 from 1 new strip = 60)
        rescan = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "A003135",
                "distributor_name": "SATGURU AGENCIES",
                "items": [
                    {
                        "sku_id": lecet_id,
                        "sku_name": "LECET TAB",
                        "qty": 1,
                        "unit": "strip",
                        "pack": "1*10",
                        "batch_no": "SPA252992",
                        "expiry_date": "2027-11-30",
                        "hsn_code": "300420",
                        "gst_rate_bps": 500,
                        "mrp_paise": 8484,
                        "cost_paise": 500,
                        "rate_paise": 500,
                    }
                ],
            },
        )
        assert rescan.status_code == 200, rescan.text

    sc = sqlite3.connect(db_file)
    sc.row_factory = sqlite3.Row
    try:
        row = sc.execute("SELECT * FROM skus WHERE id = ?", (lecet_id,)).fetchone()
        assert row["pack_size"] == 10.0
        assert row["price_basis_qty"] == 10
        assert row["stock_base_qty"] == 60.0
        assert row["is_perishable"] == 1
    finally:
        sc.close()
