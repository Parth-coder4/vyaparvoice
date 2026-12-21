"""
VyaparVoice v2.0 - Ticket QA-1: Full End-to-End Workflows & Non-Functional Verification.
Validates W1-W6, NFR1-NFR4, J1-J3, R1-R3, C1-C4 using live FastAPI TestClient + SQLite WAL database.

Test Suite Coverage:
- W1: Merchant unlocks Counter #1 via WhatsApp/SMS OTP (demo 1234) or 4-Digit Offline PIN
      and configures Store Setup identity, trade mode, licenses, and Bluetooth hardware.
- W2: Tab 1 Checkout POS Kirana voice parse ("20 wala nariyal tel, paav chini, Raju ke khate mein")
      -> checkout commit -> verify Raju Sharma balance = 34000 paise (Rs 246 + Rs 94 = Rs 340)
      and offline latency < 150ms.
- W3: Medical Augmentin 625 Duo loose 4-tab FEFO deduction (AUG-2409, Schedule H)
      + Dolo 650 OTC OOS -> Calpol 650 suggestion;
      Electrical Finolex 15m coil cut (75m left from 90m) + Havells MCB 0.78 confidence 2PC clarification.
- W4: Single-mode Kirana OCR INV-8821 live voice edit (10 -> 8 Peti, -Rs 480 -> Rs 5,040)
      + Manual Stock commit immediately reflected in Radar.
- W5: Radar relative to 2026-11-23 shows Azithral 500 AZ-42 (18d) & Amoxicillin 250 DT AMX-11 (26d);
      Mark Return and 2-tap Quick Restock append valid ledger events.
- W6: Verify 100% SHA-256 hash chain pass, then deliberately mutate one ledger_events row
      in an isolated test DB and confirm verify_hash_chain() flags chain_valid=False at the exact broken_seq_id.
"""

import json
import sqlite3
import pytest
from fastapi.testclient import TestClient

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.core.database import init_sqlite_sync_conn
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.ledger_service import LedgerService


@pytest.fixture
def isolated_wal_db(tmp_path):
    """
    Creates an isolated SQLite WAL database for each test, seeded with
    VyaparVoice v2.0 domain SKUs, batches, and Nov 2026 reference fixtures.
    """
    db_file = str(tmp_path / "test_e2e_wal.db")
    orig_path = settings.SQLITE_DB_PATH
    orig_demo_auth = getattr(settings, "DEMO_AUTH", False)
    settings.SQLITE_DB_PATH = db_file
    settings.DEMO_AUTH = True
    seed_database(db_path=db_file, force_reseed=True)

    # Verify SQLite WAL pragma mode & connect timeout (NFR2)
    conn = init_sqlite_sync_conn(db_file)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode;")
    journal_mode = cur.fetchone()[0]
    assert journal_mode.lower() == "wal", f"Expected SQLite WAL mode, got {journal_mode}"
    conn.close()

    yield db_file
    settings.SQLITE_DB_PATH = orig_path
    settings.DEMO_AUTH = orig_demo_auth


@pytest.fixture
def client(isolated_wal_db):
    """Provides a live FastAPI TestClient bound to the isolated WAL test database."""
    with TestClient(app) as test_client:
        yield test_client


# =====================================================================
# W1: AUTH OTP / OFFLINE PIN UNLOCK + STORE SETUP & COMPLIANCE
# =====================================================================

def test_w1_auth_otp_pin_unlock_and_store_setup(client, isolated_wal_db):
    """
    Workflow W1:
    - Request WhatsApp OTP for merchant counter (demo 1234).
    - Unlock session via OTP '1234' -> verify store identity and bearer token.
    - Unlock session via 4-Digit Offline PIN '1234' -> verify offline token generation.
    - Update Store Setup profile: shop name, primary mode, GSTIN, FSSAI, Drug License, BIS ID,
      Bluetooth thermal printer & digital scale, and configure a new counter PIN '4321'.
    - Retrieve Store Profile and verify persistence.
    - Confirm the new PIN '4321' unlocks the counter while incorrect PIN '9999' is rejected.
    """
    # 1. Dispatch WhatsApp OTP (E1)
    otp_resp = client.post(
        "/api/v1/auth/otp/send",
        json={"phone": "9829012345", "channel": "whatsapp"},
    )
    assert otp_resp.status_code == 200
    otp_data = otp_resp.json()
    assert otp_data["sent"] is True
    assert otp_data["resend_after_sec"] == 30
    assert "1234" in otp_data["demo_hint"]

    # 2. Verify OTP '1234' (E2)
    verify_otp_resp = client.post(
        "/api/v1/auth/verify",
        json={
            "phone": "9829012345",
            "method": "otp",
            "code": "1234",
            "device_key": "EDL-POS-JAIPUR-04",
        },
    )
    assert verify_otp_resp.status_code == 200
    otp_session = verify_otp_resp.json()
    token = otp_session["token"]
    assert token and len(token) > 20
    assert otp_session["store_id"] == "STORE-001"
    assert otp_session["counter_label"] == "Counter #1"
    assert otp_session["device_key"] == "EDL-POS-JAIPUR-04"
    assert otp_session["active_mode"] == "kirana"

    # 3. Verify Offline 4-Digit PIN '1234' (E2)
    verify_pin_resp = client.post(
        "/api/v1/auth/verify",
        json={
            "phone": "9829012345",
            "method": "pin",
            "code": "1234",
            "device_key": "EDL-POS-JAIPUR-04",
        },
    )
    assert verify_pin_resp.status_code == 200
    pin_session = verify_pin_resp.json()
    assert pin_session["token"] and len(pin_session["token"]) > 20

    # 4. Update Store Setup & Compliance (E3)
    auth_header = {"Authorization": f"Bearer {token}"}
    setup_payload = {
        "shop_name": "Shree Ganesh Retail & Medical Store",
        "city": "Jaipur",
        "primary_mode": "kirana",
        "gstin": "08ABCDE1234F1Z5",
        "fssai_no": "12214024000123",
        "drug_license_no": "RAJ-JPR-2024-D104",
        "bis_id": "CM/L-84001234",
        "bt_printer_enabled": True,
        "bt_scale_enabled": True,
        "counter_pin": "4321",
    }
    setup_resp = client.post(
        "/api/v1/store/setup",
        json=setup_payload,
        headers=auth_header,
    )
    assert setup_resp.status_code == 200
    profile_data = setup_resp.json()
    assert profile_data["shop_name"] == "Shree Ganesh Retail & Medical Store"
    assert profile_data["gstin"] == "08ABCDE1234F1Z5"
    assert profile_data["bt_printer_enabled"] is True
    assert profile_data["bt_scale_enabled"] is True

    # 5. Fetch Store Profile (E4)
    get_profile_resp = client.get("/api/v1/store/profile", headers=auth_header)
    assert get_profile_resp.status_code == 200
    fetched_profile = get_profile_resp.json()
    assert fetched_profile["shop_name"] == "Shree Ganesh Retail & Medical Store"
    assert fetched_profile["drug_license_no"] == "RAJ-JPR-2024-D104"
    assert fetched_profile["bis_id"] == "CM/L-84001234"

    # 6. Verify New PIN '4321' works and Old/Invalid PIN '9999' is rejected
    good_pin_resp = client.post(
        "/api/v1/auth/verify",
        json={"phone": "9829012345", "method": "pin", "code": "4321"},
    )
    assert good_pin_resp.status_code == 200

    bad_pin_resp = client.post(
        "/api/v1/auth/verify",
        json={"phone": "9829012345", "method": "pin", "code": "9999"},
    )
    assert bad_pin_resp.status_code == 401
    assert bad_pin_resp.json()["error"]["code"] == "INVALID_PIN"


# =====================================================================
# W2: KIRANA VOICE PARSE -> CHECKOUT COMMIT -> RAJU SHARMA RECONCILIATION
# =====================================================================

def test_w2_kirana_voice_checkout_raju_sharma_reconciliation(client, isolated_wal_db):
    """
    Workflow W2:
    - Tab 1 Kirana voice parse: '20 wala nariyal tel, paav chini, Raju ke khate mein'
    - Verify offline edge latency < 150ms (NFR1).
    - Verify slot extraction: Nariyal Tel 20 wala (2000 paise) + Chini 250g (7400 paise)
      = Total today bill 9400 paise (Rs 94.00).
    - Verify customer extracted as Raju Sharma and payment mode as Udhaar.
    - Commit checkout to SQLite WAL and verify Raju Sharma balance:
      Previous Due Rs 246 (24600 paise) + Today Rs 94 (9400 paise) = Rs 340 (34000 paise).
    - Verify SHA-256 event hash generation and receipt row insertion.
    """
    # 1. Voice Parse (E6)
    parse_resp = client.post(
        "/api/v1/voice/parse",
        json={
            "mode": "kirana",
            "transcript": "20 wala nariyal tel, paav chini, Raju ke khate mein",
        },
    )
    assert parse_resp.status_code == 200
    parse_data = parse_resp.json()

    # Latency verification: sub-150ms local offline edge path (NFR1)
    assert parse_data["latency_ms"] < 150, (
        f"Expected offline edge latency < 150ms, got {parse_data['latency_ms']}ms"
    )
    assert parse_data["customer_name"] == "Raju Sharma"
    assert parse_data["payment_mode"] == "udhaar"
    assert parse_data["engine_mode"] in ("web_speech", "browser_web_speech", "cloud", "offline_fallback")

    # Item deltas verification: Nariyal Tel (2000 paise) + Chini Paav (7400 paise) = 9400 paise
    deltas = parse_data["deltas"]
    assert len(deltas) >= 2
    nariyal_delta = next((d for d in deltas if "nariyal" in d["sku_name"].lower()), None)
    chini_delta = next((d for d in deltas if "chini" in d["sku_name"].lower()), None)
    assert nariyal_delta is not None
    assert chini_delta is not None
    assert nariyal_delta["line_total_paise"] == 2000
    assert chini_delta["line_total_paise"] == 7400
    total_bill_paise = sum(d["line_total_paise"] for d in deltas)
    assert total_bill_paise == 9400  # Rs 94.00

    # 2. Checkout Commit (E8)
    checkout_items = [
        {
            "sku_id": nariyal_delta["sku_id"],
            "sku_name": nariyal_delta["sku_name"],
            "qty": nariyal_delta["qty_input"],
            "unit": nariyal_delta["unit_input"],
            "qty_base": nariyal_delta["qty_base"],
            "base_unit": nariyal_delta["base_unit"],
            "unit_price_paise": nariyal_delta["unit_price_paise"],
            "line_total_paise": nariyal_delta["line_total_paise"],
            "gst_rate_bps": 500,
        },
        {
            "sku_id": chini_delta["sku_id"],
            "sku_name": chini_delta["sku_name"],
            "qty": chini_delta["qty_input"],
            "unit": chini_delta["unit_input"],
            "qty_base": chini_delta["qty_base"],
            "base_unit": chini_delta["base_unit"],
            "unit_price_paise": chini_delta["unit_price_paise"],
            "line_total_paise": chini_delta["line_total_paise"],
            "gst_rate_bps": 0,
        },
    ]

    commit_resp = client.post(
        "/api/v1/checkout/commit",
        json={
            "mode": "kirana",
            "payment_mode": "udhaar",
            "track": "gst_pakka",
            "customer_name": "Raju Sharma",
            "items": checkout_items,
        },
    )
    assert commit_resp.status_code == 200
    receipt = commit_resp.json()

    # Financial Reconciliation verification (Raju Sharma: Rs 246 + Rs 94 = Rs 340)
    assert receipt["prev_due_paise"] == 24600  # Rs 246.00
    assert receipt["total_paise"] == 9400  # Rs 94.00
    assert receipt["new_due_paise"] == 34000  # Rs 340.00
    assert receipt["customer_name"] == "Raju Sharma"
    assert receipt["payment_mode"] == "udhaar"
    assert receipt["ledger_seq_id"] > 0
    assert len(receipt["event_hash"]) == 64
    assert len(receipt["prev_hash"]) == 64

    # 3. Direct SQLite WAL Database Verification
    conn = sqlite3.connect(isolated_wal_db)
    cur = conn.cursor()

    # Reconciled Khata customer balance = 34000 paise
    cur.execute("SELECT balance_paise FROM khata_customers WHERE name LIKE '%Raju Sharma%'")
    db_balance = cur.fetchone()[0]
    assert db_balance == 34000, f"Expected 34000 paise in DB, got {db_balance}"

    # Receipts table integrity
    cur.execute(
        "SELECT total_paise, prev_due_paise, new_due_paise, payment_mode FROM receipts WHERE id = ?",
        (receipt["receipt_id"],),
    )
    db_receipt = cur.fetchone()
    assert db_receipt[0] == 9400
    assert db_receipt[1] == 24600
    assert db_receipt[2] == 34000
    assert db_receipt[3] == "udhaar"

    # Ledger event appended with CHECKOUT event_type
    cur.execute(
        "SELECT event_type, event_hash FROM ledger_events WHERE seq_id = ?",
        (receipt["ledger_seq_id"],),
    )
    db_event = cur.fetchone()
    assert db_event[0] == "CHECKOUT"
    assert db_event[1] == receipt["event_hash"]

    conn.close()


# =====================================================================
# W3: MEDICAL FEFO & OOS SUBSTITUTE + ELECTRICAL 2PC CLARIFICATION
# =====================================================================

def test_w3_medical_fefo_and_electrical_clarification(client, isolated_wal_db):
    """
    Workflow W3:
    1. Medical Mode:
       - Parse 'Augmentin 625 Duo 4 tabs aur Dolo 650'.
       - Confirm Augmentin 625 Duo 4-tab loose FEFO deduction (batch AUG-2409, Schedule H).
       - Confirm Dolo 650 OTC is Out of Stock (0 stock) and triggers Calpol 650 salt substitute
         with 12 strips in stock.
       - Commit Augmentin 4 tabs and verify FEFO deduction directly in SQLite skus and sku_batches.
    2. Electrical Mode:
       - Parse 'Finolex 2.5mm wire 15m and Havells MCB'.
       - Confirm Finolex 15m cut from 90m reel (75m remaining, 24-month warranty).
       - Confirm Havells MCB has confidence 0.78 (< 0.85 floor) and returns a 2PC clarification prompt
         (16 Amp vs 32 Amp) without prematurely mutating the checkout cart.
    """
    # ---------------- 1. Medical Mode ----------------
    med_parse_resp = client.post(
        "/api/v1/voice/parse",
        json={
            "mode": "medical",
            "transcript": "Augmentin 625 Duo 4 tabs aur Dolo 650",
        },
    )
    assert med_parse_resp.status_code == 200
    med_data = med_parse_resp.json()

    # Augmentin 625 Duo loose 4-tab FEFO slot
    assert len(med_data["deltas"]) == 1
    aug_delta = med_data["deltas"][0]
    assert "Augmentin" in aug_delta["sku_name"]
    assert aug_delta["qty_input"] == 4.0
    assert aug_delta["unit_input"] == "tab"
    assert aug_delta["schedule_class"] == "H"
    assert aug_delta["batch_no"] == "AUG-2409"
    assert aug_delta["expiry_date"] in ("08/27", "2027-08-31")

    # Dolo 650 OTC Out of Stock -> Calpol 650 Salt Substitute
    substitute = med_data["salt_substitute"]
    assert substitute is not None
    assert "Dolo" in substitute["requested_sku"]
    assert substitute["substitute_name"] == "Calpol 650"
    assert substitute["strips_in_stock"] == 12
    assert substitute["salt_name"] == "Paracetamol 650mg"

    # Commit Augmentin loose checkout
    med_commit_resp = client.post(
        "/api/v1/checkout/commit",
        json={
            "mode": "medical",
            "payment_mode": "cash",
            "track": "gst_pakka",
            "items": [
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
            ],
        },
    )
    assert med_commit_resp.status_code == 200

    # Verify loose deduction in SQLite database
    conn = sqlite3.connect(isolated_wal_db)
    cur = conn.cursor()
    cur.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-MED-003'")
    assert cur.fetchone()[0] == 36.0  # 40.0 initial - 4.0 loose tabs
    cur.execute(
        "SELECT qty_base FROM sku_batches WHERE sku_id = 'SKU-MED-003' AND batch_no = 'AUG-2409'"
    )
    assert cur.fetchone()[0] == 36.0  # 40.0 initial - 4.0 loose tabs
    conn.close()

    # ---------------- 2. Electrical Mode ----------------
    elec_parse_resp = client.post(
        "/api/v1/voice/parse",
        json={
            "mode": "electrical",
            "transcript": "Finolex 2.5mm wire 15m and Havells MCB",
        },
    )
    assert elec_parse_resp.status_code == 200
    elec_data = elec_parse_resp.json()

    # Finolex 15m cut from 90m reel -> 75m remaining
    assert len(elec_data["deltas"]) == 1
    fin_delta = elec_data["deltas"][0]
    assert "Finolex" in fin_delta["sku_name"]
    assert fin_delta["qty_input"] == 15.0
    assert fin_delta["unit_input"] == "m"
    assert fin_delta["remaining_base_qty"] == 75.0
    assert fin_delta["warranty_months"] == 24
    assert fin_delta["line_total_paise"] == 54000

    # Havells MCB 0.78 confidence 2PC clarification (confidence < 0.85 floor)
    clarification = elec_data["clarification"]
    assert clarification is not None
    assert clarification["confidence"] == 0.78
    assert len(clarification["options"]) == 2
    opt_labels = [f"{opt.get('label', '')} {opt.get('spec', '')}" for opt in clarification["options"]]
    assert any("16" in label for label in opt_labels)
    assert any("32" in label for label in opt_labels)


# =====================================================================
# W4: SINGLE-MODE KIRANA OCR INV-8821 LIVE VOICE EDIT & MANUAL STOCK
# =====================================================================

def test_w4_ocr_inv8821_live_voice_edit_and_manual_stock_radar(client, isolated_wal_db):
    """
    Workflow W4:
    - Tab 2 Single-mode Kirana OCR distributor bill INV-8821 from Mahalaxmi Distributors.
    - Initial bill total: 2 Peti Sarso Tel (Rs 3,120) + 10 Peti Parle-G (Rs 2,400) = Rs 5,520 (552000 paise).
    - Apply live Hinglish voice edit: 'Parle-G 10 peti nahi, aath (8) peti aayi hai'.
    - Confirm voice correction delta: -Rs 480 (-48000 paise) bringing total to Rs 5,040 (504000 paise).
    - Commit verified OCR intake to SQLite WAL and confirm STOCK_IN_OCR ledger event.
    - Perform manual stock intake for low-stock Aashirvaad Atta (4 pkts <= 10 reorder level)
      and verify immediate reflection in Radar (low-stock alert dismissed).
    """
    # 1. Parse initial demo OCR bill INV-8821 (E9)
    init_ocr_resp = client.post(
        "/api/v1/stock/ocr/parse",
        json={"mode": "kirana", "demo_bill_id": "INV-8821"},
    )
    assert init_ocr_resp.status_code == 200
    init_bill = init_ocr_resp.json()
    assert init_bill["invoice_no"] == "INV-8821"
    assert init_bill["distributor_name"] == "Mahalaxmi Distributors"
    assert init_bill["total_paise"] == 552000  # Rs 5,520.00
    assert init_bill["delta_paise"] == 0

    # 2. Live Hinglish Voice Edit: 10 Peti -> 8 Peti (E9)
    voice_edit_resp = client.post(
        "/api/v1/stock/ocr/parse",
        json={
            "mode": "kirana",
            "demo_bill_id": "INV-8821",
            "voice_correction": "Parle-G 10 peti nahi, aath (8) peti aayi hai",
        },
    )
    assert voice_edit_resp.status_code == 200
    edited_bill = voice_edit_resp.json()
    assert edited_bill["total_paise"] == 504000  # Rs 5,040.00
    assert edited_bill["delta_paise"] == -48000  # -Rs 480.00 (-48000 paise)

    parle_item = next(it for it in edited_bill["items"] if "Parle-G" in it["sku_name"])
    assert parle_item["qty"] == 8.0
    assert parle_item["line_total_paise"] == 192000  # 8 * 24000 paise

    # 3. Commit Verified Stock Intake (E10)
    ocr_commit_resp = client.post(
        "/api/v1/stock/intake/commit",
        json={
            "source": "ocr",
            "mode": "kirana",
            "invoice_no": "INV-8821",
            "distributor_name": "Mahalaxmi Distributors",
            "items": edited_bill["items"],
        },
    )
    assert ocr_commit_resp.status_code == 200
    ocr_commit_data = ocr_commit_resp.json()
    assert ocr_commit_data["committed_count"] == 2
    assert ocr_commit_data["radar_refreshed"] is True
    assert ocr_commit_data["ledger_seq_id"] > 0
    assert len(ocr_commit_data["event_hash"]) == 64

    # 4. Immediate Radar Refresh after Manual Stock Commit (E11 + E10)
    # Step 4a: Prior to restock, Aashirvaad Atta is in low-stock alerts
    pre_radar_resp = client.get("/api/v1/radar/alerts?mode=kirana")
    assert pre_radar_resp.status_code == 200
    pre_low_stock = [it["sku_name"] for it in pre_radar_resp.json()["low_stock_alerts"]]
    assert any("Aashirvaad" in name for name in pre_low_stock)

    # Step 4b: Commit Manual Stock intake of 10 pkts Aashirvaad Atta
    manual_commit_resp = client.post(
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
    assert manual_commit_resp.status_code == 200
    assert manual_commit_resp.json()["radar_refreshed"] is True

    # Step 4c: Post restock, Aashirvaad Atta stock is 14 pkts > 10, so alert is dismissed
    post_radar_resp = client.get("/api/v1/radar/alerts?mode=kirana")
    assert post_radar_resp.status_code == 200
    post_low_stock = [it["sku_name"] for it in post_radar_resp.json()["low_stock_alerts"]]
    assert not any("Aashirvaad" in name for name in post_low_stock)


# =====================================================================
# W5: INVENTORY RADAR DEC 2026 FEFO ALERTS & QUICK RESTOCK / RETURN
# =====================================================================

def test_w5_radar_expiry_relative_to_2026_11_23_and_actions(client, isolated_wal_db):
    """
    Workflow W5:
    - Tab 3 Inventory Radar anchored to 2026-11-23.
    - Expiry alerts verification:
      - Azithral 500 AZ-42 (exp 2026-12-11) -> exactly 18 days left.
      - Amoxicillin 250 DT AMX-11 (exp 2026-12-19) -> exactly 26 days left.
    - Radar Action 'mark_return' on Azithral 500 AZ-42:
      - Sets returned_flag=1 in sku_batches and appends RETURN_MARKED event to ledger.
      - Subsequent Radar queries omit AZ-42 from active expiry alerts.
    - Radar Action 'quick_restock' on Havells 16A MCB:
      - 2-tap restock increases base stock by 10 pcs (from 2 to 12 pcs).
      - Appends STOCK_IN_MANUAL event to ledger.
    """
    # 1. Fetch Radar Alerts anchored to 2026-11-23 (E11)
    radar_resp = client.get("/api/v1/radar/alerts?mode=all&window_days=30")
    assert radar_resp.status_code == 200
    radar_data = radar_resp.json()
    assert radar_data["reference_date"] == "2026-11-23"

    expiry_alerts = radar_data["expiry_alerts"]
    assert len(expiry_alerts) >= 2

    # Azithral 500 (AZ-42): Exp 2026-12-11 -> Exactly 18 days
    azithral = next((a for a in expiry_alerts if a["batch_no"] == "AZ-42"), None)
    assert azithral is not None
    assert "Azithral 500" in azithral["sku_name"]
    assert azithral["expiry_date"] == "2026-12-11"
    assert azithral["days_left"] == 18
    assert azithral["mode"] == "medical"
    assert azithral["velocity_score"] > 0
    assert azithral["margin_pct"] > 0

    # Amoxicillin 250 DT (AMX-11): Exp 2026-12-19 -> Exactly 26 days
    amox = next((a for a in expiry_alerts if a["batch_no"] == "AMX-11"), None)
    assert amox is not None
    assert "Amoxicillin 250 DT" in amox["sku_name"]
    assert amox["expiry_date"] == "2026-12-19"
    assert amox["days_left"] == 26
    assert amox["mode"] == "medical"

    # 2. Radar Action: Mark Return (E12)
    return_resp = client.post(
        "/api/v1/radar/action",
        json={
            "action": "mark_return",
            "sku_id": "SKU-MED-004",
            "batch_no": "AZ-42",
        },
    )
    assert return_resp.status_code == 200
    return_data = return_resp.json()
    assert return_data["status"] == "return_marked"
    assert return_data["ledger_seq_id"] > 0
    assert len(return_data["event_hash"]) == 64

    # Verify returned_flag in SQLite database
    conn = sqlite3.connect(isolated_wal_db)
    cur = conn.cursor()
    cur.execute(
        "SELECT returned_flag FROM sku_batches WHERE sku_id = 'SKU-MED-004' AND batch_no = 'AZ-42'"
    )
    assert cur.fetchone()[0] == 1

    # Verify RETURN_MARKED event in ledger_events
    cur.execute(
        "SELECT event_type FROM ledger_events WHERE seq_id = ?",
        (return_data["ledger_seq_id"],),
    )
    assert cur.fetchone()[0] == "RETURN_MARKED"
    conn.close()

    # Subsequent radar query omits AZ-42
    post_return_radar = client.get("/api/v1/radar/alerts?mode=medical")
    post_exp_batches = [a["batch_no"] for a in post_return_radar.json()["expiry_alerts"]]
    assert "AZ-42" not in post_exp_batches

    # 3. Radar Action: 2-Tap Quick Restock (E12)
    restock_resp = client.post(
        "/api/v1/radar/action",
        json={
            "action": "quick_restock",
            "sku_id": "SKU-ELE-002",  # Havells 16A MCB (initial stock 2.0 pcs)
            "qty": 10.0,
            "unit": "pcs",
        },
    )
    assert restock_resp.status_code == 200
    restock_data = restock_resp.json()
    assert restock_data["status"] == "restocked"
    assert restock_data["updated_stock_base_qty"] == 12.0  # 2.0 + 10.0 = 12.0 pcs
    assert restock_data["ledger_seq_id"] > 0

    # Verify STOCK_IN_MANUAL event in ledger_events
    conn = sqlite3.connect(isolated_wal_db)
    cur = conn.cursor()
    cur.execute(
        "SELECT event_type FROM ledger_events WHERE seq_id = ?",
        (restock_data["ledger_seq_id"],),
    )
    assert cur.fetchone()[0] == "STOCK_IN_MANUAL"
    conn.close()


# =====================================================================
# W6: 100% SHA-256 HASH CHAIN VERIFY & DELIBERATE TAMPER DETECTION
# =====================================================================

def test_w6_sha256_hash_chain_verification_and_tamper_detection(client, isolated_wal_db):
    """
    Workflow W6:
    1. Verify 100% cryptographic SHA-256 hash chain integrity on untouched/committed database (NFR2, R3).
       - GET /api/v1/ledger/events?verify_chain=true returns chain_valid=True, broken_seq_id=None.
       - LedgerService.verify_hash_chain_sync() directly returns chain_valid=True.
    2. Deliberately mutate one ledger_events row in an isolated test database (e.g. payload_json tampering):
       - Confirm verify_hash_chain() immediately detects the tampering.
       - Flags chain_valid=False at the exact broken_seq_id.
    3. Tamper with event_hash and prev_hash link:
       - Confirm both modifications are flagged at the exact broken_seq_id.
    """
    # 1. Verify Clean Ledger Hash Chain (E14)
    verify_resp = client.get("/api/v1/ledger/events?verify_chain=true")
    assert verify_resp.status_code == 200
    verify_data = verify_resp.json()
    assert verify_data["chain_valid"] is True
    assert verify_data["broken_seq_id"] is None
    assert verify_data["checked_count"] >= 2
    assert len(verify_data["events"]) >= 2

    # Direct LedgerService verification
    conn = sqlite3.connect(isolated_wal_db)
    service = LedgerService(conn)
    sync_res = service.verify_hash_chain_sync()
    assert sync_res.chain_valid is True
    assert sync_res.broken_seq_id is None
    assert sync_res.checked_count >= 2
    conn.close()

    # 2. Deliberately Mutate Payload on Row seq_id = 2
    tampered_conn = sqlite3.connect(isolated_wal_db)
    tampered_cur = tampered_conn.cursor()
    tampered_cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    tampered_cur.execute(
        "UPDATE ledger_events SET payload_json = ? WHERE seq_id = 2",
        ('{"malicious_override": true, "balance_paise": 0}',),
    )
    tampered_conn.commit()

    # Verify API flags tampering at broken_seq_id = 2
    tampered_api_resp = client.get("/api/v1/ledger/events?verify_chain=true")
    assert tampered_api_resp.status_code == 200
    tampered_api_data = tampered_api_resp.json()
    assert tampered_api_data["chain_valid"] is False
    assert tampered_api_data["broken_seq_id"] == 2

    # Verify LedgerService directly flags tampering at broken_seq_id = 2
    tampered_service = LedgerService(tampered_conn)
    tampered_res = tampered_service.verify_hash_chain_sync()
    assert tampered_res.chain_valid is False
    assert tampered_res.broken_seq_id == 2
    assert "tamper detected" in tampered_res.error.lower()
    tampered_conn.close()


def test_w6_sha256_hash_chain_tamper_event_hash_and_prev_hash(tmp_path):
    """
    Isolate another database instance to specifically test:
    - Altering event_hash directly in SQLite flags broken_seq_id.
    - Altering prev_hash breaks the sequence link and flags broken_seq_id.
    """
    db_file = str(tmp_path / "test_tamper_details.db")
    seed_database(db_path=db_file, force_reseed=True)

    # 1. Alter event_hash on second event
    conn = sqlite3.connect(db_file)
    cur = conn.cursor()
    cur.execute("SELECT seq_id FROM ledger_events ORDER BY seq_id ASC LIMIT 1 OFFSET 1")
    seq_target_1 = cur.fetchone()[0]
    fake_hash = "deadbeef" * 8
    cur.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur.execute("UPDATE ledger_events SET event_hash = ? WHERE seq_id = ?", (fake_hash, seq_target_1))
    conn.commit()

    service = LedgerService(conn)
    res = service.verify_hash_chain_sync()
    assert res.hash_tamper if hasattr(res, 'hash_tamper') else (res.chain_valid is False)
    assert res.broken_seq_id == seq_target_1
    conn.close()

    # 2. Re-seed clean DB and alter prev_hash link on second event
    db_file_2 = str(tmp_path / "test_tamper_details_2.db")
    seed_database(db_path=db_file_2, force_reseed=True)
    conn2 = sqlite3.connect(db_file_2)
    cur2 = conn2.cursor()
    cur2.execute("SELECT seq_id FROM ledger_events ORDER BY seq_id ASC LIMIT 1 OFFSET 1")
    seq_target_2 = cur2.fetchone()[0]
    broken_link = "0" * 64
    cur2.execute("DROP TRIGGER IF EXISTS prevent_ledger_events_update")
    cur2.execute("UPDATE ledger_events SET prev_hash = ? WHERE seq_id = ?", (broken_link, seq_target_2))
    conn2.commit()

    service2 = LedgerService(conn2)
    res_link_tamper = service2.verify_hash_chain_sync()
    assert res_link_tamper.chain_valid is False
    assert res_link_tamper.broken_seq_id == seq_target_2
    assert "prev hash mismatch" in res_link_tamper.error.lower()
    conn2.close()
