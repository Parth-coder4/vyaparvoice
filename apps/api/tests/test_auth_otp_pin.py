import pytest
import sqlite3
import time
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.core.config import settings
from apps.api.app.services.auth_service import (
    sign_session_token,
    verify_session_token,
    verify_token,
    hash_pin_code,
    verify_pin_code,
)


@pytest.fixture(scope="module", autouse=True)
def setup_auth_test_db(tmp_path_factory):
    """Seed test database and configure settings.SQLITE_DB_PATH."""
    tmp_dir = tmp_path_factory.mktemp("auth_db")
    db_path = str(tmp_dir / "test_auth.db")
    settings.SQLITE_DB_PATH = db_path
    settings.DEMO_AUTH = True
    seed_database(db_path=db_path, force_reseed=True)
    yield db_path


@pytest.mark.asyncio
async def test_otp_send_whatsapp_and_sms():
    """E1: Test OTP dispatch over WhatsApp and SMS channels."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. WhatsApp send
        res = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "9829012345", "channel": "whatsapp"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["sent"] is True
        assert data["resend_after_sec"] == 30
        assert "1234" in data["demo_hint"]

        # 2. Resend within 30s triggers 429 Cooldown
        res_cooldown = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "9829012345", "channel": "whatsapp"},
        )
        assert res_cooldown.status_code == 429
        err = res_cooldown.json()["error"]
        assert err["code"] == "OTP_RESEND_COOLDOWN"

        # 3. SMS send for a different phone number
        res_sms = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "+91 98230 41198", "channel": "sms"},
        )
        assert res_sms.status_code == 200
        assert res_sms.json()["sent"] is True

        # 4. Invalid channel rejection
        res_invalid = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "9829099999", "channel": "telegram"},
        )
        assert res_invalid.status_code == 400
        assert res_invalid.json()["error"]["code"] == "INVALID_CHANNEL"


@pytest.mark.asyncio
async def test_otp_verification_demo_1234_and_invalid():
    """E2: Test OTP verification with demo 1234 and rejection of invalid code."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Valid demo OTP 1234
        res = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "otp",
                "code": "1234",
                "device_key": "EDL-POS-JAIPUR-04",
            },
        )
        assert res.status_code == 200, res.text
        session = res.json()
        assert session["token"] is not None
        assert session["store_id"] == "STORE-001"
        assert session["counter_label"] == "Counter #1"
        assert session["device_key"] == "EDL-POS-JAIPUR-04"
        assert session["active_mode"] in ("kirana", "medical", "electrical")
        assert session["setup_complete"] is True

        # Verify token payload
        payload = verify_session_token(session["token"])
        assert payload["store_id"] == "STORE-001"
        assert payload["device_key"] == "EDL-POS-JAIPUR-04"

        # 2. Invalid OTP rejection
        res_bad = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "otp",
                "code": "8888",
                "device_key": "EDL-POS-JAIPUR-04",
            },
        )
        assert res_bad.status_code == 401
        assert res_bad.json()["error"]["code"] == "INVALID_OTP"


@pytest.mark.asyncio
async def test_offline_pin_verification_and_invalid():
    """E2: Test 4-Digit Offline Counter PIN verification against stores.pin_hash in SQLite."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Valid PIN (1234 seeded in stores.pin_hash)
        res = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "1234",
                "device_key": "EDL-POS-JAIPUR-04",
            },
        )
        assert res.status_code == 200, res.text
        session = res.json()
        assert session["store_id"] == "STORE-001"
        assert session["token"] is not None

        # 2. Invalid PIN rejection
        res_bad = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "9999",
                "device_key": "EDL-POS-JAIPUR-04",
            },
        )
        assert res_bad.status_code == 401
        assert res_bad.json()["error"]["code"] == "INVALID_PIN"

        # 3. Malformed PIN (non-digit or length != 4)
        res_malformed = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "12",
                "device_key": "EDL-POS-JAIPUR-04",
            },
        )
        assert res_malformed.status_code == 400
        assert res_malformed.json()["error"]["code"] == "INVALID_CODE_FORMAT"


@pytest.mark.asyncio
async def test_store_profile_and_setup_endpoints(setup_auth_test_db):
    """E3 & E4: Test Store Profile retrieval and Store Setup configuration with compliance."""
    db_path = setup_auth_test_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Unauthenticated request to GET /api/v1/store/profile -> 401
        res_unauth = await client.get("/api/v1/store/profile")
        assert res_unauth.status_code == 401
        assert res_unauth.json()["error"]["code"] == "UNAUTHORIZED"

        # 2. Login to acquire signed bearer session token
        auth_res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9829012345", "method": "pin", "code": "1234"},
        )
        token = auth_res.json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 3. GET /api/v1/store/profile with valid token -> 200
        res_prof = await client.get("/api/v1/store/profile", headers=headers)
        assert res_prof.status_code == 200
        prof = res_prof.json()
        assert prof["store_id"] == "STORE-001"
        assert prof["shop_name"] == "Shree Ganesh Retail and Medical"
        assert prof["city"] == "Jaipur"
        assert prof["device_key"] == "EDL-POS-JAIPUR-04"
        assert prof["bt_printer_enabled"] is True
        assert prof["bt_scale_enabled"] is True

        # 4. POST /api/v1/store/setup to update Store Setup & Compliance
        setup_payload = {
            "shop_name": "Shree Ganesh Retail, Pharma & Electricals",
            "city": "Jaipur West",
            "primary_mode": "medical",
            "gstin": "08ABCDE1234F1Z9",
            "fssai_no": "12214024000999",
            "drug_license_no": "RAJ-JPR-2024-D999",
            "bis_id": "CM/L-8200145999",
            "bt_printer_enabled": True,
            "bt_scale_enabled": False,
            "counter_pin": "5678",
        }
        res_setup = await client.post(
            "/api/v1/store/setup",
            json=setup_payload,
            headers=headers,
        )
        assert res_setup.status_code == 200, res_setup.text
        updated_prof = res_setup.json()
        assert updated_prof["shop_name"] == "Shree Ganesh Retail, Pharma & Electricals"
        assert updated_prof["city"] == "Jaipur West"
        assert updated_prof["primary_mode"] == "medical"
        assert updated_prof["gstin"] == "08ABCDE1234F1Z9"
        assert updated_prof["drug_license_no"] == "RAJ-JPR-2024-D999"
        assert updated_prof["bt_printer_enabled"] is True
        assert updated_prof["bt_scale_enabled"] is False

        # 5. Direct SQLite verification
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        cur.execute("SELECT shop_name, pin_hash, active_mode FROM stores WHERE id = 'STORE-001'")
        db_row = cur.fetchone()
        assert db_row[0] == "Shree Ganesh Retail, Pharma & Electricals"
        assert db_row[1].startswith("scrypt$v=1$")
        assert verify_pin_code("5678", db_row[1])[0] is True
        assert db_row[2] == "medical"
        conn.close()

        # 6. Verify authentication with new PIN "5678" succeeds and old PIN "1234" fails
        res_new_pin = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9829012345", "method": "pin", "code": "5678"},
        )
        assert res_new_pin.status_code == 200
        assert res_new_pin.json()["active_mode"] == "medical"

        res_old_pin = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9829012345", "method": "pin", "code": "1234"},
        )
        assert res_old_pin.status_code == 401
        assert res_old_pin.json()["error"]["code"] == "INVALID_PIN"


@pytest.mark.asyncio
async def test_tampered_token_rejection():
    """Verify that tampered or corrupted bearer tokens are rejected with 401."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Create a valid token and tamper with the signature
        valid_token = sign_session_token({
            "sub": "STORE-001",
            "store_id": "STORE-001",
            "iat": int(time.time()),
            "exp": int(time.time()) + 3600,
            "token_version": 1,
        })
        parts = valid_token.split(".")
        tampered_token = f"{parts[0]}.{parts[1]}.{parts[2][:-4]}ffff"

        res = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {tampered_token}"},
        )
        assert res.status_code == 401
        assert res.json()["error"]["code"] == "UNAUTHORIZED"


@pytest.mark.asyncio
async def test_multi_account_registration_pin_only_and_complete_data_isolation(setup_auth_test_db):
    """Two accounts with same last-4 phone digits get distinct isolated stores and PIN-only access."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        reg_a = await client.post(
            "/api/v1/auth/register",
            json={
                "phone": "9811112345",
                "shop_name": "Alpha Medical",
                "city": "Jaipur",
                "primary_mode": "medical",
                "pin": "4321",
                "device_key": "DEV-SHARED-1",
            },
        )
        assert reg_a.status_code == 201, reg_a.text
        sess_a = reg_a.json()

        reg_b = await client.post(
            "/api/v1/auth/register",
            json={
                "phone": "9822212345",
                "shop_name": "Beta Kirana",
                "city": "Kota",
                "primary_mode": "kirana",
                "pin": "8765",
                "device_key": "DEV-SHARED-1",
            },
        )
        assert reg_b.status_code == 201, reg_b.text
        sess_b = reg_b.json()

        # No last-4-digit store_id collision
        assert sess_a["store_id"] != sess_b["store_id"]

        # Duplicate phone rejected cleanly (409)
        dup = await client.post(
            "/api/v1/auth/register",
            json={
                "phone": "9811112345",
                "shop_name": "Evil Clone",
                "city": "Delhi",
                "primary_mode": "kirana",
                "pin": "1111",
            },
        )
        assert dup.status_code == 409
        assert dup.json()["error"]["code"] == "PHONE_ALREADY_REGISTERED"

        # Wrong PIN on Store A rejected (401)
        bad_pin = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9811112345", "method": "pin", "code": "8765", "device_key": "DEV-SHARED-1"},
        )
        assert bad_pin.status_code == 401
        assert bad_pin.json()["error"]["code"] == "INVALID_PIN"

        # Correct Phone + PIN unlocks respective store
        ok_a = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9811112345", "method": "pin", "code": "4321", "device_key": "DEV-SHARED-1"},
        )
        assert ok_a.status_code == 200
        assert ok_a.json()["store_id"] == sess_a["store_id"]

        # Stock intake in Store A is completely invisible to Store B
        hdr_a = {"Authorization": f"Bearer {sess_a['token']}"}
        hdr_b = {"Authorization": f"Bearer {sess_b['token']}"}
        intake = await client.post(
            "/api/v1/stock/intake/commit",
            headers=hdr_a,
            json={
                "source": "ocr",
                "mode": "medical",
                "invoice_no": "INV-ALPHA-1",
                "distributor_name": "Alpha Pharma",
                "items": [
                    {
                        "sku_id": None,
                        "sku_name": "ALPHA TAB 100",
                        "qty": 5,
                        "unit": "strip",
                        "pack": "10TAB",
                        "batch_no": "AL-01",
                        "expiry_date": "2029-01-31",
                        "hsn_code": "3004",
                        "gst_rate_bps": 500,
                        "mrp_paise": 5000,
                        "cost_paise": 2000,
                    }
                ],
            },
        )
        assert intake.status_code == 200, intake.text

        skus_a = await client.get("/api/v1/catalog/skus", headers=hdr_a)
        skus_b = await client.get("/api/v1/catalog/skus", headers=hdr_b)
        assert len(skus_a.json()["items"]) == 1
        assert skus_a.json()["items"][0]["name"] == "ALPHA TAB 100"
        assert len(skus_b.json()["items"]) == 0
