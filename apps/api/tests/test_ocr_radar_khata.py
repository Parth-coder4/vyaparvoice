"""
VyaparVoice v2.0 - Ticket FEAT-2 Comprehensive Test Suite.
Tests Endpoints: E9, E10, E11, E12, E13, E14, E15.
Validates:
- OCR Vision service with Gemini and offline fallback (demo Kirana bill INV-8821).
- Live Hinglish voice correction delta math (-48000 paise / -Rs 480 to 504000 paise / Rs 5,040).
- Atomic stock intake commit across OCR, voice, and manual sources with ledger event logging.
- Inventory Radar date calculations against DEMO_REFERENCE_DATE (2026-11-23):
  Azithral 500 AZ-42 (18 days), Amoxicillin 250 DT AMX-11 (26 days).
- Low-stock alerts across Kirana, Medical, Electrical with velocity and margin %.
- Mode filtering (all, kirana, medical, electrical).
- Immediate Radar refresh after manual stock intake.
- Radar actions: mark_return (RETURN_MARKED event), whatsapp_alert (wa.me link), quick_restock.
- Customer Khata retrieval, search, and prefilled WhatsApp reminder text.
- Append-only cryptographic SHA-256 ledger verification and tamper detection.
- Dual-Track receipt retrieval (gst_pakka vs estimate).
"""

import json
import sqlite3
import pytest
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.ledger_service import LedgerService, CheckoutCommitRequest


@pytest.fixture
def test_db(tmp_path):
    """Provides an isolated seeded SQLite database for each test function."""
    db_file = str(tmp_path / "test_ocr_radar_khata.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


# =====================================================================
# 1. ENDPOINT E9: OCR DISTRIBUTOR BILL PARSE & LIVE VOICE CORRECTION
# =====================================================================

@pytest.mark.asyncio
async def test_e9_ocr_parse_initial_demo_bill(test_db):
    """E9: Test initial single-mode Kirana demo bill INV-8821 from Mahalaxmi Distributors."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/stock/ocr/parse",
            json={"mode": "kirana", "demo_bill_id": "INV-8821"},
        )
        assert res.status_code == 200
        bill = res.json()

        assert bill["invoice_no"] == "INV-8821"
        assert bill["distributor_name"] == "Mahalaxmi Distributors"
        assert bill["invoice_date"] == "2026-11-23"
        assert bill["mode"] == "kirana"
        assert bill["engine_mode"] in ("offline_fallback", "cloud")
        assert len(bill["items"]) == 2

        sarso = next(item for item in bill["items"] if "Sarso" in item["sku_name"])
        assert sarso["qty"] == 2.0
        assert sarso["unit"] == "peti"
        assert sarso["rate_paise"] == 156000
        assert sarso["line_total_paise"] == 312000

        parle = next(item for item in bill["items"] if "Parle-G" in item["sku_name"])
        assert parle["qty"] == 10.0
        assert parle["unit"] == "peti"
        assert parle["rate_paise"] == 24000
        assert parle["line_total_paise"] == 240000

        # Initial total = 312000 + 240000 = 552000 paise (Rs 5,520)
        assert bill["total_paise"] == 552000
        assert bill["delta_paise"] == 0
        assert bill["voice_note"] is None


@pytest.mark.asyncio
async def test_e9_ocr_parse_voice_correction_delta(test_db):
    """
    E9: Live Hinglish voice correction reduces Parle-G from 10 Peti to 8 Peti:
    delta_paise = -48000 (-Rs 480) and total_paise = 504000 (Rs 5,040).
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/stock/ocr/parse",
            json={
                "mode": "kirana",
                "demo_bill_id": "INV-8821",
                "voice_correction": "Parle-G 10 peti nahi, aath (8) peti aayi hai",
            },
        )
        assert res.status_code == 200
        bill = res.json()

        assert bill["invoice_no"] == "INV-8821"
        assert bill["total_paise"] == 504000  # Rs 5,040
        assert bill["delta_paise"] == -48000  # -Rs 480

        parle = next(item for item in bill["items"] if "Parle-G" in item["sku_name"])
        assert parle["qty"] == 8.0
        assert parle["line_total_paise"] == 192000

        assert bill["voice_note"] is not None
        assert "-Rs 480" in bill["voice_note"] or "8 Peti" in bill["voice_note"]


# =====================================================================
# 2. ENDPOINT E10: ATOMIC STOCK INTAKE COMMIT & RADAR REFRESH
# =====================================================================

@pytest.mark.asyncio
async def test_e10_stock_intake_commit_ocr(test_db):
    """E10: Atomically commit corrected OCR bill intake, update batches, and append STOCK_IN_OCR ledger event."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Check initial stock
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-004'")  # Sarso Tel 1L
        initial_sarso_stock = cur.fetchone()[0]
        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-005'")  # Parle-G 80g
        initial_parle_stock = cur.fetchone()[0]
        conn.close()

        # Commit stock intake from corrected bill (2 Peti Sarso Tel + 8 Peti Parle-G)
        intake_req = {
            "source": "ocr",
            "mode": "kirana",
            "invoice_no": "INV-8821",
            "distributor_name": "Mahalaxmi Distributors",
            "items": [
                {
                    "sku_id": "SKU-KIR-004",
                    "sku_name": "Sarso Tel 1L",
                    "qty": 2.0,
                    "unit": "peti",
                    "pack_unit": "peti",
                    "batch_no": "ST-991",
                    "expiry_date": "2027-09-30",
                    "mrp_paise": 15500,
                },
                {
                    "sku_id": "SKU-KIR-005",
                    "sku_name": "Parle-G 80g",
                    "qty": 8.0,
                    "unit": "peti",
                    "pack_unit": "peti",
                    "batch_no": "PG-2609",
                    "expiry_date": "2027-05-31",
                    "mrp_paise": 1000,
                },
            ],
        }

        res = await client.post("/api/v1/stock/intake/commit", json=intake_req)
        assert res.status_code == 200
        data = res.json()

        assert data["committed_count"] == 2
        assert data["radar_refreshed"] is True
        assert data["ledger_seq_id"] > 0
        assert len(data["event_hash"]) == 64
        assert "SKU-KIR-004" in data["updated_sku_ids"]
        assert "SKU-KIR-005" in data["updated_sku_ids"]

        # Verify database stock in base units:
        # Sarso Tel: pack_size = 12.0 -> 2 peti = 24.0 L
        # Parle-G: pack_size = 24.0 -> 8 peti = 192.0 pkts
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-004'")
        new_sarso_stock = cur.fetchone()[0]
        assert new_sarso_stock == initial_sarso_stock + 24.0

        cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-005'")
        new_parle_stock = cur.fetchone()[0]
        assert new_parle_stock == initial_parle_stock + 192.0

        # Verify ledger event
        cur.execute(
            "SELECT event_type, payload_json FROM ledger_events WHERE seq_id = ?",
            (data["ledger_seq_id"],),
        )
        evt = cur.fetchone()
        assert evt[0] == "STOCK_IN_OCR"
        payload = json.loads(evt[1])
        assert payload["invoice_no"] == "INV-8821"
        assert payload["item_count"] == 2
        conn.close()


@pytest.mark.asyncio
async def test_e10_stock_intake_commit_voice_and_manual(test_db):
    """E10: Commit voice restock and manual stock entries, verifying ledger event types."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Voice Restock intake
        voice_res = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "voice",
                "mode": "medical",
                "distributor_name": "Rajasthan Pharma Distributors",
                "items": [
                    {
                        "sku_id": "SKU-MED-003",
                        "sku_name": "Augmentin 625 Duo",
                        "qty": 5.0,
                        "unit": "strip",
                        "batch_no": "AUG-2409",
                    }
                ],
            },
        )
        assert voice_res.status_code == 200
        voice_data = voice_res.json()
        assert voice_data["radar_refreshed"] is True

        # Verify STOCK_IN_VOICE event
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute(
            "SELECT event_type FROM ledger_events WHERE seq_id = ?",
            (voice_data["ledger_seq_id"],),
        )
        assert cur.fetchone()[0] == "STOCK_IN_VOICE"

        # 2. Manual stock intake
        manual_res = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "manual",
                "mode": "electrical",
                "items": [
                    {
                        "sku_id": "SKU-ELE-002",
                        "sku_name": "Havells 16A MCB",
                        "qty": 10.0,
                        "unit": "pcs",
                        "batch_no": "HV-16A-26",
                    }
                ],
            },
        )
        assert manual_res.status_code == 200
        manual_data = manual_res.json()
        cur.execute(
            "SELECT event_type FROM ledger_events WHERE seq_id = ?",
            (manual_data["ledger_seq_id"],),
        )
        assert cur.fetchone()[0] == "STOCK_IN_MANUAL"
        conn.close()


# =====================================================================
# 3. ENDPOINT E11: INVENTORY RADAR ALERTS & 18d / 26d DATE MATH
# =====================================================================

@pytest.mark.asyncio
async def test_e11_radar_alerts_expiry_math_and_low_stock(test_db):
    """
    E11: Verify 18d and 26d Dec 2026 expiry calculations strictly against 2026-11-23.
    Asserts Azithral 500 AZ-42 (18 days) and Amoxicillin 250 DT AMX-11 (26 days).
    Asserts low-stock SKUs with velocity and margin %.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get("/api/v1/radar/alerts?mode=all&window_days=30")
        assert res.status_code == 200
        data = res.json()

        assert data["reference_date"] == "2026-11-23"
        assert data["mode"] == "all"

        # 1. EXPIRY ALERTS CHECK
        exp_alerts = data["expiry_alerts"]
        assert len(exp_alerts) >= 2

        # Azithral 500 AZ-42: Exp 2026-12-11 -> Exactly 18 days!
        azithral = next((a for a in exp_alerts if a["batch_no"] == "AZ-42"), None)
        assert azithral is not None
        assert "Azithral 500" in azithral["sku_name"]
        assert azithral["expiry_date"] == "2026-12-11"
        assert azithral["days_left"] == 18
        assert azithral["alert_type"] == "expiry"
        assert azithral["mode"] == "medical"
        assert azithral["margin_pct"] > 0
        assert azithral["velocity_score"] > 0

        # Amoxicillin 250 DT AMX-11: Exp 2026-12-19 -> Exactly 26 days!
        amox = next((a for a in exp_alerts if a["batch_no"] == "AMX-11"), None)
        assert amox is not None
        assert "Amoxicillin 250 DT" in amox["sku_name"]
        assert amox["expiry_date"] == "2026-12-19"
        assert amox["days_left"] == 26
        assert amox["alert_type"] == "expiry"
        assert amox["mode"] == "medical"

        # 2. LOW STOCK ALERTS CHECK
        low_stock = data["low_stock_alerts"]
        low_stock_names = [item["sku_name"] for item in low_stock]

        # Kirana: Aashirvaad Shudh Chakki Atta 5kg (stock 4 <= reorder 10)
        assert any("Aashirvaad" in name for name in low_stock_names)
        atta_item = next(item for item in low_stock if "Aashirvaad" in item["sku_name"])
        assert atta_item["mode"] == "kirana"
        assert atta_item["stock_base_qty"] == 4.0
        assert atta_item["reorder_level"] == 10.0
        assert atta_item["velocity_score"] == 90
        # Margin: (24500 - 21500) / 24500 * 100 = 12.2%
        assert atta_item["margin_pct"] == 12.2

        # Medical: Calpol 650 Tablet (stock 120 <= reorder 150)
        assert any("Calpol 650" in name for name in low_stock_names)
        calpol_item = next(item for item in low_stock if "Calpol 650" in item["sku_name"])
        assert calpol_item["mode"] == "medical"
        assert calpol_item["velocity_score"] == 94
        # Margin: (320 - 240) / 320 * 100 = 25.0%
        assert calpol_item["margin_pct"] == 25.0

        # Electrical: Havells 16A MCB (stock 2 <= reorder 8)
        assert any("Havells 16A" in name for name in low_stock_names)
        mcb_item = next(item for item in low_stock if "Havells 16A" in item["sku_name"])
        assert mcb_item["mode"] == "electrical"
        assert mcb_item["stock_base_qty"] == 2.0
        assert mcb_item["reorder_level"] == 8.0
        assert mcb_item["velocity_score"] == 85
        # Margin: (19500 - 15500) / 19500 * 100 = 20.5%
        assert mcb_item["margin_pct"] == 20.5


@pytest.mark.asyncio
async def test_e11_radar_alerts_mode_filtering(test_db):
    """E11: Test mode filtering (kirana, medical, electrical)."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Kirana filter
        k_res = await client.get("/api/v1/radar/alerts?mode=kirana")
        assert k_res.status_code == 200
        k_data = k_res.json()
        assert all(item["mode"] == "kirana" for item in k_data["expiry_alerts"])
        assert all(item["mode"] == "kirana" for item in k_data["low_stock_alerts"])
        assert any("Aashirvaad" in item["sku_name"] for item in k_data["low_stock_alerts"])

        # Medical filter
        m_res = await client.get("/api/v1/radar/alerts?mode=medical")
        assert m_res.status_code == 200
        m_data = m_res.json()
        assert all(item["mode"] == "medical" for item in m_data["expiry_alerts"])
        assert all(item["mode"] == "medical" for item in m_data["low_stock_alerts"])
        assert any("Azithral" in item["sku_name"] for item in m_data["expiry_alerts"])

        # Electrical filter
        e_res = await client.get("/api/v1/radar/alerts?mode=electrical")
        assert e_res.status_code == 200
        e_data = e_res.json()
        assert all(item["mode"] == "electrical" for item in e_data["low_stock_alerts"])
        assert any("Havells 16A" in item["sku_name"] for item in e_data["low_stock_alerts"])


@pytest.mark.asyncio
async def test_e11_immediate_radar_refresh_after_manual_stock(test_db):
    """
    E11 & E10: Immediate Radar refresh after manual stock:
    Aashirvaad Atta is initially low stock (4 pkts <= 10 reorder).
    Adding 10 pkts via manual intake brings stock to 14 pkts > 10.
    Radar immediately reflects this and omits Aashirvaad Atta from low-stock alerts.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Pre-condition: Aashirvaad Atta is in low-stock
        pre_res = await client.get("/api/v1/radar/alerts?mode=kirana")
        pre_low_stock = [item["sku_name"] for item in pre_res.json()["low_stock_alerts"]]
        assert any("Aashirvaad" in name for name in pre_low_stock)

        # 2. Commit manual stock intake (10 pkts)
        commit_res = await client.post(
            "/api/v1/stock/intake/commit",
            json={
                "source": "manual",
                "mode": "kirana",
                "items": [
                    {
                        "sku_id": "SKU-KIR-003",
                        "sku_name": "Aashirvaad Shudh Chakki Atta 5kg",
                        "qty": 10.0,
                        "unit": "pkt",
                        "batch_no": "AA-2611A",
                    }
                ],
            },
        )
        assert commit_res.status_code == 200
        assert commit_res.json()["radar_refreshed"] is True

        # 3. Post-condition: Query radar immediately
        post_res = await client.get("/api/v1/radar/alerts?mode=kirana")
        post_low_stock = [item["sku_name"] for item in post_res.json()["low_stock_alerts"]]
        assert not any("Aashirvaad" in name for name in post_low_stock)


# =====================================================================
# 4. ENDPOINT E12: RADAR ACTIONS (MARK_RETURN, WHATSAPP, QUICK_RESTOCK)
# =====================================================================

@pytest.mark.asyncio
async def test_e12_radar_action_mark_return(test_db):
    """E12: mark_return sets returned_flag=1, appends RETURN_MARKED ledger event, and removes from expiry alerts."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/radar/action",
            json={
                "action": "mark_return",
                "sku_id": "SKU-MED-004",  # Azithral 500
                "batch_no": "AZ-42",
            },
        )
        assert res.status_code == 200
        data = res.json()

        assert data["status"] == "return_marked"
        assert data["ledger_seq_id"] > 0
        assert len(data["event_hash"]) == 64

        # Verify ledger event
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute(
            "SELECT event_type, payload_json FROM ledger_events WHERE seq_id = ?",
            (data["ledger_seq_id"],),
        )
        evt = cur.fetchone()
        assert evt[0] == "RETURN_MARKED"
        assert "AZ-42" in evt[1]

        # Verify batch returned_flag=1 in DB
        cur.execute(
            "SELECT returned_flag FROM sku_batches WHERE sku_id = 'SKU-MED-004' AND batch_no = 'AZ-42'"
        )
        assert cur.fetchone()[0] == 1
        conn.close()

        # Subsequent Radar query no longer returns AZ-42 in active expiry alerts
        radar_res = await client.get("/api/v1/radar/alerts?mode=medical")
        batches_in_radar = [a["batch_no"] for a in radar_res.json()["expiry_alerts"]]
        assert "AZ-42" not in batches_in_radar


@pytest.mark.asyncio
async def test_e12_radar_action_whatsapp_alert(test_db):
    """E12: whatsapp_alert generates prefilled wa.me URL with distributor, batch, and expiry details."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/radar/action",
            json={
                "action": "whatsapp_alert",
                "sku_id": "SKU-MED-005",  # Amoxicillin 250 DT
                "batch_no": "AMX-11",
            },
        )
        assert res.status_code == 200
        data = res.json()

        assert data["status"] == "whatsapp_alert_generated"
        assert data["whatsapp_url"] is not None
        assert data["whatsapp_url"].startswith("https://wa.me/")
        assert "AMX-11" in data["whatsapp_url"]
        assert "Amoxicillin" in data["whatsapp_url"]


@pytest.mark.asyncio
async def test_e12_radar_action_quick_restock(test_db):
    """E12: quick_restock executes 2-tap inline restock and appends STOCK_IN_MANUAL event."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Initial MCB stock is 2.0 pcs
        res = await client.post(
            "/api/v1/radar/action",
            json={
                "action": "quick_restock",
                "sku_id": "SKU-ELE-002",  # Havells 16A MCB
                "qty": 10.0,
                "unit": "pcs",
            },
        )
        assert res.status_code == 200
        data = res.json()

        assert data["status"] == "restocked"
        assert data["updated_stock_base_qty"] == 12.0  # 2 + 10 = 12 pcs
        assert data["ledger_seq_id"] > 0

        # Verify ledger event
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute(
            "SELECT event_type FROM ledger_events WHERE seq_id = ?",
            (data["ledger_seq_id"],),
        )
        assert cur.fetchone()[0] == "STOCK_IN_MANUAL"
        conn.close()


# =====================================================================
# 5. ENDPOINT E13: KHATA CUSTOMER SEARCH & WHATSAPP REMINDERS
# =====================================================================

@pytest.mark.asyncio
async def test_e13_khata_customers_list_and_search(test_db):
    """
    E13: Fetch customer Khatas, verify Raju Sharma (Rs 246 / 24600 paise),
    prefilled WhatsApp reminder text, and search filter.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Full customer list
        res = await client.get("/api/v1/khata/customers")
        assert res.status_code == 200
        data = res.json()

        customers = data["customers"]
        assert len(customers) >= 5
        assert data["total_receivable_paise"] > 0

        # Raju Sharma check
        raju = next((c for c in customers if c["name"] == "Raju Sharma"), None)
        assert raju is not None
        assert raju["balance_paise"] == 24600  # Rs 246.00
        assert raju["phone"] == "9829123401"
        assert "Raju Sharma" in raju["whatsapp_reminder_text"]
        assert "246.00" in raju["whatsapp_reminder_text"]

        # Search query check
        search_res = await client.get("/api/v1/khata/customers?search=raju")
        assert search_res.status_code == 200
        s_data = search_res.json()
        assert len(s_data["customers"]) == 1
        assert s_data["customers"][0]["name"] == "Raju Sharma"


# =====================================================================
# 6. ENDPOINT E14: CRYPTOGRAPHIC SHA-256 LEDGER AUDIT & TAMPER DETECTION
# =====================================================================

@pytest.mark.asyncio
async def test_e14_ledger_events_verify_chain_and_tamper_detection(test_db):
    """E14: Verify intact SHA-256 hash chain and immediate detection of tampered records."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Intact Chain Verification
        res = await client.get("/api/v1/ledger/events?verify_chain=true")
        assert res.status_code == 200
        data = res.json()

        assert data["chain_valid"] is True
        assert data["broken_seq_id"] is None
        assert data["checked_count"] >= 2
        assert len(data["events"]) >= 2

        # 2. Tamper Simulation: Mutate payload in SQLite
        conn = sqlite3.connect(test_db)
        cur = conn.cursor()
        cur.execute("SELECT seq_id FROM ledger_events ORDER BY seq_id DESC LIMIT 1")
        last_seq_id = cur.fetchone()[0]

        # Alter the payload maliciously (drop trigger to simulate out-of-band disk modification)
        cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
        cur.execute(
            "UPDATE ledger_events SET payload_json = '{\"tampered\": true}' WHERE seq_id = ?",
            (last_seq_id,),
        )
        conn.commit()
        conn.close()

        # 3. Verification must immediately fail and identify the broken seq_id
        tampered_res = await client.get("/api/v1/ledger/events?verify_chain=true")
        assert tampered_res.status_code == 200
        t_data = tampered_res.json()

        assert t_data["chain_valid"] is False
        assert t_data["broken_seq_id"] == last_seq_id


# =====================================================================
# 7. ENDPOINT E15: DUAL-TRACK RECEIPTS (GST_PAKKA VS ESTIMATE)
# =====================================================================

@pytest.mark.asyncio
async def test_e15_dual_track_receipt_fetch(test_db):
    """
    E15: Fetch receipt by ID and toggle Dual-Track:
    gst_pakka: subtotal_paise + gst_paise == total_paise.
    estimate: gst_paise == 0, subtotal_paise == total_paise.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # First commit a POS checkout to create a receipt
        checkout_res = await client.post(
            "/api/v1/checkout/commit",
            json={
                "mode": "kirana",
                "payment_mode": "cash",
                "track": "gst_pakka",
                "items": [
                    {
                        "sku_id": "SKU-KIR-001",
                        "sku_name": "Nariyal Tel 20",
                        "qty": 1.0,
                        "qty_base": 1.0,
                        "unit_price_paise": 2000,
                        "line_total_paise": 2000,
                        "gst_rate_bps": 500,
                    }
                ],
            },
        )
        assert checkout_res.status_code == 200
        receipt = checkout_res.json()
        receipt_id = receipt["receipt_id"]

        # 1. Fetch as gst_pakka
        pakka_res = await client.get(f"/api/v1/receipts/{receipt_id}?track=gst_pakka")
        assert pakka_res.status_code == 200
        pakka = pakka_res.json()
        assert pakka["track"] == "gst_pakka"
        assert pakka["subtotal_paise"] + pakka["gst_paise"] == pakka["total_paise"]
        assert pakka["gst_paise"] > 0

        # 2. Toggle to estimate track
        est_res = await client.get(f"/api/v1/receipts/{receipt_id}?track=estimate")
        assert est_res.status_code == 200
        est = est_res.json()
        assert est["track"] == "estimate"
        assert est["gst_paise"] == 0
        assert est["subtotal_paise"] == est["total_paise"]
        assert est["total_paise"] == pakka["total_paise"]  # Total paise preserved!

        # 3. Non-existent receipt 404 test
        not_found_res = await client.get("/api/v1/receipts/NON-EXISTENT-REC-999")
        assert not_found_res.status_code == 404
