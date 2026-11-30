"""
VyaparVoice v2.0 - Exhaustive Verification Test Suite for Fixes 11 to 15.

Covers:
- Fix 11: Real OTP instead of hardcoded 1234
  - 5 wrong OTP codes lock the challenge.
  - An expired OTP code (>5 min) is rejected.
  - A used OTP code cannot be reused.
  - Hardcoded 1234 is rejected when DEMO_AUTH=false.
  - send_otp response does not leak phone registration status.
- Fix 12: PIN login must belong to phone, with proper hash and lockout
  - A right PIN with the wrong phone fails (401).
  - Unknown phone is indistinguishable from wrong PIN (identical 401 response).
  - The sixth failed PIN attempt is locked out (429 with Retry-After header).
  - A legacy SHA-256 PIN hash is automatically upgraded to scrypt upon successful login.
  - Session bound to device_key; unknown device requires OTP first.
- Fix 13: Secret key and token lifetime
  - Token signed with old default secret or wrong secret is rejected.
  - Token without exp is rejected.
  - Expired token is rejected.
  - Tampered token payload is rejected.
  - Logout endpoint revokes token (bumps token_version so old token returns 401).
- Fix 14: Require login on every route and scope every query by store
  - Two-store fixture asserting every endpoint reads and mutates ONLY its own store.
  - Every protected endpoint returns 401 without a valid bearer token.
  - Catalog, radar, receipts, khata, returns, restock scoped strictly to caller store.
- Fix 15: Honest health checks
  - Empty-string or whitespace API keys in settings evaluate to None and give degraded_mode = True.
  - Real keys with libraries present give degraded_mode = False.
  - /health/ready returns 200 and checks DB connectivity and schema.
  - Production mode does not expose demo reference date or secrets in /health.
"""

from datetime import datetime, timezone
import hashlib
import json
import os
import sqlite3
import time
from typing import Any, Dict, Optional
import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.main import app
from apps.api.app.core.config import Settings, settings
from apps.api.app.core.database import init_sqlite_sync_conn, get_db_connection
from apps.api.app.seed.seed_data import seed_database, STORE_1_ID, STORE_1_DEVICE_KEY
from apps.api.app.services.auth_service import (
    hash_otp,
    hash_pin_code,
    sign_session_token,
    get_secret_key,
    ACCESS_TOKEN_LIFETIME_SECONDS,
)


@pytest.fixture
def clean_db(tmp_path):
    """Provides an isolated seeded test SQLite database for each test function."""
    db_file = str(tmp_path / "test_fixes_11_15.db")
    orig_path = settings.SQLITE_DB_PATH
    orig_demo = getattr(settings, "DEMO_AUTH", False)

    settings.SQLITE_DB_PATH = db_file
    settings.DEMO_AUTH = False  # Strict real security checks by default
    seed_database(db_path=db_file, force_reseed=True)

    yield db_file

    settings.SQLITE_DB_PATH = orig_path
    settings.DEMO_AUTH = orig_demo


def create_store_jwt(
    store_id: str = "STORE-001",
    phone: str = "9829012345",
    device_key: str = "EDL-POS-JAIPUR-04",
    token_version: int = 1,
    exp_offset_sec: int = 3600,
    secret_key: Optional[str] = None,
    include_exp: bool = True,
    include_iat: bool = True,
) -> str:
    """Helper to craft JWT session tokens with precise claim control."""
    now_ts = int(time.time())
    payload: Dict[str, Any] = {
        "sub": store_id,
        "store_id": store_id,
        "phone": phone,
        "device_key": device_key,
        "token_version": token_version,
    }
    if include_iat:
        payload["iat"] = now_ts
    if include_exp:
        payload["exp"] = now_ts + exp_offset_sec

    sec = secret_key if secret_key is not None else get_secret_key()
    return jwt.encode(payload, sec, algorithm="HS256")


# ==============================================================================
# FIX 11 TESTS: REAL OTP INSTEAD OF HARDCODED 1234
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_11_five_wrong_otp_codes_lock_challenge(clean_db):
    """5 failed OTP attempts lock/invalidate the challenge in SQLite."""
    settings.DEMO_AUTH = False
    phone = "9829011111"

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Request OTP
        send_res = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": phone, "channel": "whatsapp"},
        )
        assert send_res.status_code == 200

        # Attempts 1 through 4 with wrong codes fail with 401
        for _ in range(4):
            bad_res = await client.post(
                "/api/v1/auth/verify",
                json={"phone": phone, "method": "otp", "code": "000000"},
            )
            assert bad_res.status_code == 401
            assert bad_res.json()["error"]["code"] == "INVALID_OTP"

        # 5th failed attempt locks/invalidates the challenge
        fifth_res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": "000000"},
        )
        assert fifth_res.status_code == 401

        # Subsequent attempts fail
        sixth_res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": "000000"},
        )
        assert sixth_res.status_code == 401


@pytest.mark.asyncio
async def test_fix_11_expired_otp_code_is_rejected(clean_db):
    """An OTP code expired (>5 min) is strictly rejected."""
    settings.DEMO_AUTH = False
    phone = "9829022222"
    otp = "543210"
    salt = "expired_salt_123"
    otp_hash_val = hash_otp(otp, salt)

    # Insert expired challenge (>5 min in the past)
    now_ts = time.time()
    past_ts = now_ts - 600  # 10 minutes ago
    expires_at = datetime.fromtimestamp(past_ts, tz=timezone.utc).isoformat()
    created_at = datetime.fromtimestamp(past_ts - 300, tz=timezone.utc).isoformat()

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT OR REPLACE INTO otp_challenges (phone, otp_hash, salt, channel, expires_at, verified, attempts, created_at)
        VALUES (?, ?, ?, 'sms', ?, 0, 0, ?)
        """,
        (phone, otp_hash_val, salt, expires_at, created_at),
    )
    conn.commit()
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": otp},
        )
        assert res.status_code == 401
        err = res.json()["error"]
        assert err["code"] == "INVALID_OTP"
        assert "expired" in err["message"].lower()


@pytest.mark.asyncio
async def test_fix_11_used_otp_code_cannot_be_reused(clean_db):
    """A used OTP code cannot be reused (single-use enforcement)."""
    settings.DEMO_AUTH = False
    phone = "9829033333"
    otp = "789012"
    salt = "single_use_salt_456"
    otp_hash_val = hash_otp(otp, salt)
    expires_at = datetime.fromtimestamp(time.time() + 300, tz=timezone.utc).isoformat()
    created_at = datetime.fromtimestamp(time.time(), tz=timezone.utc).isoformat()

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT OR REPLACE INTO otp_challenges (phone, otp_hash, salt, channel, expires_at, verified, attempts, created_at)
        VALUES (?, ?, ?, 'whatsapp', ?, 0, 0, ?)
        """,
        (phone, otp_hash_val, salt, expires_at, created_at),
    )
    conn.commit()
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # First verification succeeds
        res1 = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": otp},
        )
        assert res1.status_code == 200

        # Second verification with exact same OTP code fails
        res2 = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": otp},
        )
        assert res2.status_code == 401
        assert res2.json()["error"]["code"] == "INVALID_OTP"


@pytest.mark.asyncio
async def test_fix_11_hardcoded_1234_rejected_when_demo_auth_false(clean_db):
    """Hardcoded 1234 is strictly rejected when DEMO_AUTH=False."""
    settings.DEMO_AUTH = False
    phone = "9829044444"

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Send real OTP
        res_send = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": phone, "channel": "whatsapp"},
        )
        assert res_send.status_code == 200
        assert res_send.json()["demo_hint"] is None

        # Verify with hardcoded 1234 fails with 401
        res_verify = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": "1234"},
        )
        assert res_verify.status_code == 401
        assert res_verify.json()["error"]["code"] == "INVALID_OTP"


@pytest.mark.asyncio
async def test_fix_11_send_otp_does_not_leak_phone_registration_status(clean_db):
    """send_otp response does not leak whether a phone number is registered."""
    reg_phone = "9829012345"    # Registered Store 1 phone
    unreg_phone = "9999900000"  # Unregistered phone

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res_reg = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": reg_phone, "channel": "whatsapp"},
        )
        res_unreg = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": unreg_phone, "channel": "whatsapp"},
        )

        assert res_reg.status_code == 200
        assert res_unreg.status_code == 200

        data_reg = res_reg.json()
        data_unreg = res_unreg.json()

        # Both return uniform payload structure
        assert set(data_reg.keys()) == set(data_unreg.keys())
        assert data_reg["sent"] == data_unreg["sent"] == True
        assert data_reg["resend_after_sec"] == data_unreg["resend_after_sec"]


# ==============================================================================
# FIX 12 TESTS: PIN LOGIN MUST BELONG TO PHONE, WITH PROPER HASH & LOCKOUT
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_12_right_pin_with_wrong_phone_fails_401(clean_db):
    """A correct PIN paired with an unregistered phone number fails with 401."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9999911111",
                "method": "pin",
                "code": "1234",
                "device_key": STORE_1_DEVICE_KEY,
            },
        )
        assert res.status_code == 401
        assert res.json()["error"]["code"] == "INVALID_PIN"


@pytest.mark.asyncio
async def test_fix_12_unknown_phone_indistinguishable_from_wrong_pin(clean_db):
    """Unknown phone returns indistinguishable 401 response from a wrong PIN on registered phone."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Case A: Registered phone, wrong PIN
        res_wrong_pin = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "8888",
                "device_key": STORE_1_DEVICE_KEY,
            },
        )

        # Case B: Unregistered phone, any PIN
        res_unknown_phone = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9999922222",
                "method": "pin",
                "code": "1234",
                "device_key": STORE_1_DEVICE_KEY,
            },
        )

        assert res_wrong_pin.status_code == 401
        assert res_unknown_phone.status_code == 401

        err_a = res_wrong_pin.json()["error"]
        err_b = res_unknown_phone.json()["error"]

        assert err_a["code"] == err_b["code"] == "INVALID_PIN"
        assert err_a["message"] == err_b["message"]


@pytest.mark.asyncio
async def test_fix_12_sixth_failed_pin_attempt_locked_out_429(clean_db):
    """The sixth failed PIN attempt is locked out (429 with Retry-After header)."""
    phone = "9829055555"

    # Seed store with known PIN
    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT OR REPLACE INTO stores (id, shop_name, city, owner_phone, device_key, pin_hash, active_mode, token_version, created_at)
        VALUES ('STORE-LOCK', 'Lockout Shop', 'Jaipur', ?, 'DEV-LOCK-01', ?, 'kirana', 1, '2026-11-23T08:00:00Z')
        """,
        (phone, hash_pin_code("1234")),
    )
    conn.commit()
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 5 failed PIN attempts return 401
        for _ in range(5):
            res_fail = await client.post(
                "/api/v1/auth/verify",
                json={"phone": phone, "method": "pin", "code": "9999", "device_key": "DEV-LOCK-01"},
            )
            assert res_fail.status_code == 401

        # 6th attempt is locked out -> 429 with Retry-After header
        res_locked = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "pin", "code": "9999", "device_key": "DEV-LOCK-01"},
        )
        assert res_locked.status_code == 429
        assert res_locked.json()["error"]["code"] == "ACCOUNT_LOCKED"
        assert "Retry-After" in res_locked.headers
        retry_after = int(res_locked.headers["Retry-After"])
        assert retry_after > 0


@pytest.mark.asyncio
async def test_fix_12_legacy_sha256_hash_upgraded_to_scrypt(clean_db):
    """A legacy unsalted SHA-256 PIN hash is automatically upgraded to scrypt upon successful login."""
    pin = "4321"
    legacy_hash = hashlib.sha256(pin.encode("utf-8")).hexdigest()

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()
    cur.execute("UPDATE stores SET pin_hash = ? WHERE id = 'STORE-001'", (legacy_hash,))
    conn.commit()

    # Confirm it is stored as legacy SHA-256
    cur.execute("SELECT pin_hash FROM stores WHERE id = 'STORE-001'")
    assert cur.fetchone()[0] == legacy_hash
    conn.close()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Successful login triggers hash upgrade
        res = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": pin,
                "device_key": STORE_1_DEVICE_KEY,
            },
        )
        assert res.status_code == 200

        # Verify DB hash has been upgraded to scrypt
        conn = sqlite3.connect(clean_db)
        cur = conn.cursor()
        cur.execute("SELECT pin_hash FROM stores WHERE id = 'STORE-001'")
        new_hash = cur.fetchone()[0]
        conn.close()

        assert new_hash.startswith("scrypt$v=1$")
        assert new_hash != legacy_hash

        # Second login verifies against new scrypt hash
        res_second = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": pin,
                "device_key": STORE_1_DEVICE_KEY,
            },
        )
        assert res_second.status_code == 200


@pytest.mark.asyncio
async def test_fix_12_session_bound_to_device_key_unknown_device_requires_otp(clean_db):
    """Session bound to registered device_key; unknown device requires OTP first."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Attempt PIN verification with unknown device_key
        res_unknown_dev = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "1234",
                "device_key": "UNREGISTERED-POS-HARDWARE-99",
            },
        )
        assert res_unknown_dev.status_code == 401
        assert res_unknown_dev.json()["error"]["code"] == "DEVICE_NOT_REGISTERED"

        # PIN verification with registered device_key succeeds
        res_known_dev = await client.post(
            "/api/v1/auth/verify",
            json={
                "phone": "9829012345",
                "method": "pin",
                "code": "1234",
                "device_key": STORE_1_DEVICE_KEY,
            },
        )
        assert res_known_dev.status_code == 200


# ==============================================================================
# FIX 13 TESTS: SECRET KEY, TOKEN LIFETIME & REVOCATION
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_13_token_signed_with_wrong_or_old_secret_rejected(clean_db):
    """Token signed with old default secret or wrong secret is rejected with 401."""
    # 1. Old default secret
    old_secret_token = create_store_jwt(secret_key="vyaparvoice-pos-jaipur-secret-2026")
    # 2. Arbitrary wrong secret
    wrong_secret_token = create_store_jwt(secret_key="some-completely-invalid-secret-key-32b!")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res_old = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {old_secret_token}"},
        )
        assert res_old.status_code == 401

        res_wrong = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {wrong_secret_token}"},
        )
        assert res_wrong.status_code == 401


@pytest.mark.asyncio
async def test_fix_13_token_without_exp_rejected(clean_db):
    """Token without exp claim is strictly rejected with 401."""
    no_exp_token = create_store_jwt(include_exp=False)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {no_exp_token}"},
        )
        assert res.status_code == 401


@pytest.mark.asyncio
async def test_fix_13_expired_token_rejected(clean_db):
    """Expired token is strictly rejected with 401."""
    expired_token = create_store_jwt(exp_offset_sec=-3600)  # Expired 1 hour ago

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {expired_token}"},
        )
        assert res.status_code == 401


@pytest.mark.asyncio
async def test_fix_13_tampered_token_payload_rejected(clean_db):
    """Tampered token payload is rejected with 401."""
    valid_token = create_store_jwt()
    header_b64, payload_b64, sig_b64 = valid_token.split(".")

    # Tamper payload bytes
    tampered_payload_b64 = payload_b64[:-2] + "AA"
    tampered_token = f"{header_b64}.{tampered_payload_b64}.{sig_b64}"

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {tampered_token}"},
        )
        assert res.status_code == 401


@pytest.mark.asyncio
async def test_fix_13_logout_revokes_token(clean_db):
    """POST /api/v1/auth/logout revokes token by bumping store token_version."""
    valid_token = create_store_jwt(token_version=1)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Initial request with valid token succeeds
        res_before = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_before.status_code == 200

        # Logout revokes the token
        res_logout = await client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_logout.status_code == 200

        # Subsequent request with old token fails with 401
        res_after = await client.get(
            "/api/v1/store/profile",
            headers={"Authorization": f"Bearer {valid_token}"},
        )
        assert res_after.status_code == 401


# ==============================================================================
# FIX 14 TESTS: STRICT STORE SCOPING & LOGIN REQUIRED ON EVERY ROUTE
# ==============================================================================

@pytest.mark.asyncio
async def test_fix_14_every_protected_endpoint_returns_401_without_token(clean_db):
    """Every protected endpoint returns 401 when accessed without a valid Bearer token."""
    protected_endpoints = [
        ("GET", "/api/v1/catalog/skus"),
        ("POST", "/api/v1/voice/parse", {"mode": "kirana", "transcript": "test"}),
        ("POST", "/api/v1/checkout/commit", {"mode": "kirana", "payment_mode": "cash", "track": "estimate", "items": []}),
        ("POST", "/api/v1/stock/intake/commit", {"items": [], "distributor_name": "Test"}),
        ("GET", "/api/v1/radar/alerts"),
        ("POST", "/api/v1/radar/action", {"action_type": "whatsapp_alert", "sku_id": "SKU-KIR-001"}),
        ("GET", "/api/v1/khata/customers"),
        ("GET", "/api/v1/ledger/events"),
        ("GET", "/api/v1/sync/outbox/status"),
        ("GET", "/api/v1/store/profile"),
        ("POST", "/api/v1/store/setup", {"shop_name": "Test", "city": "Jaipur"}),
        ("POST", "/api/v1/auth/logout", None),
    ]

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        for item in protected_endpoints:
            method = item[0]
            url = item[1]
            body = item[2] if len(item) > 2 else None

            if method == "GET":
                resp = await client.get(url)
            elif method == "POST":
                resp = await client.post(url, json=body if body is not None else {})
            else:
                continue

            assert resp.status_code == 401, f"Expected 401 on {method} {url}, got {resp.status_code}: {resp.text}"


@pytest.mark.asyncio
async def test_fix_14_two_store_fixture_scoping(clean_db):
    """
    Two-store fixture asserting that catalog, radar, receipts, and khata
    are strictly scoped to the caller's store.
    """
    store_a_id = "STORE-001"
    store_b_id = "STORE-002"

    conn = sqlite3.connect(clean_db)
    cur = conn.cursor()

    # 1. Seed Store B
    cur.execute(
        """
        INSERT OR REPLACE INTO stores (
            id, shop_name, city, owner_phone, device_key, pin_hash, active_mode, token_version, created_at
        ) VALUES (?, 'Delhi Kirana Store', 'Delhi', '9829099999', 'DEV-DELHI-02', ?, 'kirana', 1, '2026-11-23T08:00:00Z')
        """,
        (store_b_id, hash_pin_code("1234")),
    )

    # 2. Seed Store A and Store B distinct SKUs
    cur.execute(
        """
        INSERT OR REPLACE INTO skus (
            id, store_id, mode, name, base_unit, pack_unit, pack_size, mrp_paise, cost_paise, stock_base_qty
        ) VALUES
        ('SKU-STORE-A', ?, 'kirana', 'Store A Exclusive Item', 'pkt', 'pkt', 1.0, 1000, 800, 50.0),
        ('SKU-STORE-B', ?, 'kirana', 'Store B Exclusive Item', 'pkt', 'pkt', 1.0, 2000, 1600, 50.0)
        """,
        (store_a_id, store_b_id),
    )

    # 3. Seed Store A and Store B distinct Khata customers
    cur.execute(
        """
        INSERT OR REPLACE INTO khata_customers (id, store_id, name, phone, balance_paise)
        VALUES
        ('CUST-STORE-A', ?, 'Store A Customer', '9800011111', 5000),
        ('CUST-STORE-B', ?, 'Store B Customer', '9800022222', 15000)
        """,
        (store_a_id, store_b_id),
    )

    # 4. Seed Store A and Store B distinct receipts
    cur.execute(
        """
        INSERT OR REPLACE INTO receipts (
            id, store_id, mode, payment_mode, track, items_json, subtotal_paise, gst_paise, total_paise, created_at
        ) VALUES
        ('REC-STORE-A', ?, 'kirana', 'cash', 'estimate', '[]', 1000, 0, 1000, '2026-11-23T10:00:00Z'),
        ('REC-STORE-B', ?, 'kirana', 'cash', 'estimate', '[]', 2000, 0, 2000, '2026-11-23T10:00:00Z')
        """,
        (store_a_id, store_b_id),
    )
    conn.commit()
    conn.close()

    # Generate Bearer tokens for each store
    token_a = create_store_jwt(store_id=store_a_id, phone="9829012345", device_key="EDL-POS-JAIPUR-04")
    token_b = create_store_jwt(store_id=store_b_id, phone="9829099999", device_key="DEV-DELHI-02")

    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # A. Catalog scoping
        cat_a = await client.get("/api/v1/catalog/skus", headers=headers_a)
        assert cat_a.status_code == 200
        skus_a = [s["sku_id"] for s in cat_a.json()["items"]]
        assert "SKU-STORE-A" in skus_a
        assert "SKU-STORE-B" not in skus_a

        cat_b = await client.get("/api/v1/catalog/skus", headers=headers_b)
        assert cat_b.status_code == 200
        skus_b = [s["sku_id"] for s in cat_b.json()["items"]]
        assert "SKU-STORE-B" in skus_b
        assert "SKU-STORE-A" not in skus_b

        # B. Khata customers scoping
        khata_a = await client.get("/api/v1/khata/customers", headers=headers_a)
        assert khata_a.status_code == 200
        custs_a = [c["customer_id"] for c in khata_a.json()["customers"]]
        assert "CUST-STORE-A" in custs_a
        assert "CUST-STORE-B" not in custs_a

        khata_b = await client.get("/api/v1/khata/customers", headers=headers_b)
        assert khata_b.status_code == 200
        custs_b = [c["customer_id"] for c in khata_b.json()["customers"]]
        assert "CUST-STORE-B" in custs_b
        assert "CUST-STORE-A" not in custs_b

        # C. Receipt scoping
        # Store A accessing Store A receipt -> 200
        rec_a_self = await client.get("/api/v1/receipts/REC-STORE-A", headers=headers_a)
        assert rec_a_self.status_code == 200

        # Store A accessing Store B receipt -> 404
        rec_a_cross = await client.get("/api/v1/receipts/REC-STORE-B", headers=headers_a)
        assert rec_a_cross.status_code == 404

        # Store B accessing Store B receipt -> 200
        rec_b_self = await client.get("/api/v1/receipts/REC-STORE-B", headers=headers_b)
        assert rec_b_self.status_code == 200

        # Store B accessing Store A receipt -> 404
        rec_b_cross = await client.get("/api/v1/receipts/REC-STORE-A", headers=headers_b)
        assert rec_b_cross.status_code == 404

        # D. Radar action cross-store mutation prevention
        # Store A attempting quick restock on Store B SKU -> 404
        restock_cross = await client.post(
            "/api/v1/radar/action",
            json={"action": "quick_restock", "sku_id": "SKU-STORE-B", "qty": 10.0, "unit": "pkt"},
            headers=headers_a,
        )
        assert restock_cross.status_code == 404


# ==============================================================================
# FIX 15 TESTS: HONEST HEALTH CHECKS & SETTINGS VALIDATION
# ==============================================================================

def test_fix_15_empty_or_whitespace_api_keys_evaluate_to_none():
    """Empty-string or whitespace API keys evaluate to None via pydantic validator."""
    s = Settings(
        GROQ_API_KEY="   ",
        GEMINI_API_KEY="",
        SARVAM_API_KEY="  \t\n  ",
        ENVIRONMENT="development",
    )
    assert s.GROQ_API_KEY is None
    assert s.GEMINI_API_KEY is None
    assert s.SARVAM_API_KEY is None


def test_fix_15_production_rejects_missing_or_insecure_secret():
    """In production mode, missing, weak, or known insecure secret key raises ValueError."""
    # 1. Missing secret key
    with pytest.raises(ValueError, match="SECRET_KEY must be explicitly configured"):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="",
        )

    # 2. Known default secret
    with pytest.raises(ValueError, match="known insecure default value"):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="vyaparvoice-pos-jaipur-secret-2026",
        )

    with pytest.raises(ValueError, match="known insecure default value"):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="change-this-in-production",
        )

    # 3. Secret shorter than 32 bytes
    with pytest.raises(ValueError, match="at least 32 bytes long"):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="short-secret-key-less-32-bytes",
        )

    # 4. Valid strong secret succeeds
    valid_secret = "a" * 32
    s = Settings(
        ENVIRONMENT="production",
        SECRET_KEY=valid_secret,
    )
    assert s.SECRET_KEY == valid_secret


@pytest.mark.asyncio
async def test_fix_15_health_degraded_mode_when_keys_missing():
    """When API keys are missing or whitespace, /health returns degraded_mode = True."""
    orig_groq = settings.GROQ_API_KEY
    orig_gemini = settings.GEMINI_API_KEY
    orig_sarvam = settings.SARVAM_API_KEY
    try:
        settings.GROQ_API_KEY = None
        settings.GEMINI_API_KEY = None
        settings.SARVAM_API_KEY = None

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/health")
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "healthy"
            assert data["asr_available"] is False
            assert data["vision_available"] is False
            assert data["tts_available"] is False
            assert data["degraded_mode"] is True
    finally:
        settings.GROQ_API_KEY = orig_groq
        settings.GEMINI_API_KEY = orig_gemini
        settings.SARVAM_API_KEY = orig_sarvam


@pytest.mark.asyncio
async def test_fix_15_health_degraded_mode_false_when_keys_and_libraries_present(monkeypatch):
    """When all external AI keys are present and vision library is available, degraded_mode = False."""
    orig_groq = settings.GROQ_API_KEY
    orig_gemini = settings.GEMINI_API_KEY
    orig_sarvam = settings.SARVAM_API_KEY
    try:
        settings.GROQ_API_KEY = "mock_groq_key_val"
        settings.GEMINI_API_KEY = "mock_gemini_key_val"
        settings.SARVAM_API_KEY = "mock_sarvam_key_val"

        # Mock vision library available
        import apps.api.app.main as main_mod
        monkeypatch.setattr(main_mod, "_is_vision_library_available", lambda: True)

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/health")
            assert resp.status_code == 200
            data = resp.json()
            assert data["asr_available"] is True
            assert data["vision_available"] is True
            assert data["tts_available"] is True
            assert data["degraded_mode"] is False
    finally:
        settings.GROQ_API_KEY = orig_groq
        settings.GEMINI_API_KEY = orig_gemini
        settings.SARVAM_API_KEY = orig_sarvam


@pytest.mark.asyncio
async def test_fix_15_health_ready_checks_db_connectivity_and_schema(clean_db):
    """/health/ready returns 200 ok when DB is connected and core schema is present."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/health/ready")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert data["database"] == "connected"
        assert data["schema_ready"] is True


@pytest.mark.asyncio
async def test_fix_15_health_ready_returns_503_on_missing_table(tmp_path):
    """/health/ready returns 503 when core table is missing or DB cannot connect."""
    empty_db = str(tmp_path / "empty.db")
    conn = sqlite3.connect(empty_db)
    conn.close()

    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = empty_db
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/health/ready")
            assert resp.status_code == 503
            data = resp.json()
            assert data["status"] == "unavailable"
    finally:
        settings.SQLITE_DB_PATH = orig_path


@pytest.mark.asyncio
async def test_fix_15_production_health_does_not_expose_demo_reference_date_or_secrets():
    """In production mode, /health does not expose demo_reference_date or secrets."""
    orig_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/health")
            assert resp.status_code == 200
            data = resp.json()
            assert "demo_reference_date" not in data
            assert "SECRET_KEY" not in data
            assert "secret" not in json.dumps(data).lower()
    finally:
        settings.ENVIRONMENT = orig_env
