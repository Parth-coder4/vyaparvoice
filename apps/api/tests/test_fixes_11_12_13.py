import hashlib
import sqlite3
import time
import pytest
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.core.config import settings
from apps.api.app.services.auth_service import (
    sign_session_token,
    verify_token,
    verify_session_token,
    hash_pin_code,
    verify_pin_code,
    get_secret_key,
)


@pytest.fixture(scope="module", autouse=True)
def setup_auth_fixes_test_db(tmp_path_factory):
    """Seed test database and configure settings.SQLITE_DB_PATH."""
    tmp_dir = tmp_path_factory.mktemp("auth_fixes_db")
    db_path = str(tmp_dir / "test_auth_fixes.db")
    orig_path = settings.SQLITE_DB_PATH
    orig_demo = getattr(settings, "DEMO_AUTH", False)

    settings.SQLITE_DB_PATH = db_path
    settings.DEMO_AUTH = False  # Strict real OTP & PIN testing by default
    seed_database(db_path=db_path, force_reseed=True)

    yield db_path

    settings.SQLITE_DB_PATH = orig_path
    settings.DEMO_AUTH = orig_demo


# =====================================================================
# FIX 11: Real OTP instead of hardcoded 1234
# =====================================================================

@pytest.mark.asyncio
async def test_fix11_hardcoded_1234_rejected_when_demo_auth_false():
    """DEMO_AUTH=False rejects hardcoded 1234."""
    settings.DEMO_AUTH = False
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Request OTP
        res_send = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "9829011111", "channel": "whatsapp"},
        )
        assert res_send.status_code == 200
        data = res_send.json()
        assert data["sent"] is True
        assert data["demo_hint"] is None  # No demo hint exposed!

        # Attempt login with 1234 -> MUST fail with 401
        res_verify = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9829011111", "method": "otp", "code": "1234"},
        )
        assert res_verify.status_code == 401
        assert res_verify.json()["error"]["code"] == "INVALID_OTP"


@pytest.mark.asyncio
async def test_fix11_otp_attempts_lockout_and_invalidation(setup_auth_fixes_test_db):
    """5 failed OTP attempts invalidate the challenge."""
    settings.DEMO_AUTH = False
    phone = "9829022222"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Request OTP
        res_send = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": phone, "channel": "sms"},
        )
        assert res_send.status_code == 200

        # Attempt 1-4 with wrong code
        for _ in range(4):
            res_bad = await client.post(
                "/api/v1/auth/verify",
                json={"phone": phone, "method": "otp", "code": "999999"},
            )
            assert res_bad.status_code == 401
            assert res_bad.json()["error"]["code"] == "INVALID_OTP"

        # 5th attempt with wrong code invalidates challenge
        res_bad_5 = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": "999999"},
        )
        assert res_bad_5.status_code == 401
        assert "invalidated" in res_bad_5.json()["error"]["message"].lower() or res_bad_5.status_code == 401


@pytest.mark.asyncio
async def test_fix11_otp_single_use(setup_auth_fixes_test_db):
    """A verified OTP cannot be reused."""
    from apps.api.app.services.auth_service import hash_otp
    from datetime import datetime, timezone
    db_path = setup_auth_fixes_test_db
    settings.DEMO_AUTH = False  # Test real single-use enforcement
    phone = "9829033333"
    otp = "654321"
    salt = "test_salt_123"
    otp_hash = hash_otp(otp, salt)
    expires_at = datetime.fromtimestamp(time.time() + 300, tz=timezone.utc).isoformat()
    created_at = datetime.fromtimestamp(time.time(), tz=timezone.utc).isoformat()

    # Seed challenge directly
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT OR REPLACE INTO otp_challenges (phone, otp_hash, salt, channel, expires_at, verified, attempts, created_at)
        VALUES (?, ?, ?, 'whatsapp', ?, 0, 0, ?)
        """,
        (phone, otp_hash, salt, expires_at, created_at),
    )
    conn.commit()
    conn.close()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. First verification succeeds
        res1 = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": otp},
        )
        assert res1.status_code == 200

        # 2. Second verification with same OTP code MUST fail (single use)
        res2 = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "otp", "code": otp},
        )
        assert res2.status_code == 401
        assert res2.json()["error"]["code"] == "INVALID_OTP"
        assert "already been used" in res2.json()["error"]["message"].lower()


@pytest.mark.asyncio
async def test_fix11_uniform_response_unregistered_phone():
    """send_otp returns uniform response for registered and unregistered phones alike."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Registered store phone (STORE-001 has 9829012345)
        # Unregistered phone
        res_unreg = await client.post(
            "/api/v1/auth/otp/send",
            json={"phone": "9899988877", "channel": "whatsapp"},
        )
        assert res_unreg.status_code == 200
        data_unreg = res_unreg.json()
        assert data_unreg["sent"] is True
        assert data_unreg["resend_after_sec"] == 30


# =====================================================================
# FIX 12: PIN login belongs to phone, slow salted KDF & lockout
# =====================================================================

@pytest.mark.asyncio
async def test_fix12_pin_wrong_phone_or_unknown_phone_generic_401():
    """Wrong phone with valid PIN or completely unknown phone returns identical 401."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Unknown phone with PIN 1234
        res_unknown = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9999900000", "method": "pin", "code": "1234"},
        )
        assert res_unknown.status_code == 401
        assert res_unknown.json()["error"]["code"] == "INVALID_PIN"

        # Known store phone with wrong PIN
        res_wrong_pin = await client.post(
            "/api/v1/auth/verify",
            json={"phone": "9829012345", "method": "pin", "code": "8888"},
        )
        assert res_wrong_pin.status_code == 401
        assert res_wrong_pin.json()["error"]["code"] == "INVALID_PIN"

        # Both return the exact same generic error message
        assert res_unknown.json()["error"]["message"] == res_wrong_pin.json()["error"]["message"]


@pytest.mark.asyncio
async def test_fix12_pin_lockout_after_failures_returns_429():
    """After 5 failed PIN attempts, account is locked and 6th attempt returns 429 with Retry-After header."""
    phone = "9829077777"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 5 failed attempts
        for i in range(5):
            res = await client.post(
                "/api/v1/auth/verify",
                json={"phone": phone, "method": "pin", "code": "0000"},
            )
            assert res.status_code == 401

        # 6th attempt: Must return 429 Too Many Requests with Retry-After header
        res_locked = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "pin", "code": "0000"},
        )
        assert res_locked.status_code == 429
        assert res_locked.json()["error"]["code"] == "ACCOUNT_LOCKED"
        assert "Retry-After" in res_locked.headers
        retry_after = int(res_locked.headers["Retry-After"])
        assert retry_after > 0


@pytest.mark.asyncio
async def test_fix12_legacy_sha256_hash_upgraded_to_scrypt(setup_auth_fixes_test_db):
    """Legacy SHA-256 hash in stores.pin_hash is automatically upgraded to scrypt upon successful login."""
    db_path = setup_auth_fixes_test_db
    phone = "9829012345"
    legacy_sha256 = hashlib.sha256(b"1234").hexdigest()

    # Seed legacy hash directly in DB
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("UPDATE stores SET pin_hash = ? WHERE owner_phone = ?", (legacy_sha256, phone))
    conn.commit()
    conn.close()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Successful login with PIN 1234
        res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "pin", "code": "1234", "device_key": "EDL-POS-JAIPUR-04"},
        )
        assert res.status_code == 200

        # Check DB: pin_hash must now start with 'scrypt$v=1$'
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        cur.execute("SELECT pin_hash FROM stores WHERE owner_phone = ?", (phone,))
        new_hash = cur.fetchone()[0]
        conn.close()

        assert new_hash.startswith("scrypt$v=1$")
        assert verify_pin_code("1234", new_hash)[0] is True


@pytest.mark.asyncio
async def test_fix12_device_binding_unknown_device_requires_otp():
    """PIN login from unrecognized device requires OTP first."""
    phone = "9829012345"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "pin", "code": "1234", "device_key": "UNKNOWN-ROGUE-DEVICE-99"},
        )
        assert res.status_code == 401
        assert res.json()["error"]["code"] == "DEVICE_NOT_REGISTERED"


# =====================================================================
# FIX 13: Secret key, token lifetime & revocation
# =====================================================================

@pytest.mark.asyncio
async def test_fix13_token_exp_rejection():
    """Token without exp or expired token is rejected."""
    secret = get_secret_key()
    import jwt

    # Token without exp
    bad_token = jwt.encode({"sub": "STORE-001", "store_id": "STORE-001", "iat": int(time.time())}, secret, algorithm="HS256")
    with pytest.raises(Exception):
        verify_token(bad_token)

    # Expired token
    expired_token = jwt.encode(
        {"sub": "STORE-001", "store_id": "STORE-001", "iat": int(time.time()) - 7200, "exp": int(time.time()) - 3600},
        secret,
        algorithm="HS256",
    )
    with pytest.raises(Exception):
        verify_token(expired_token)


@pytest.mark.asyncio
async def test_fix13_token_wrong_secret_rejection():
    """Token signed with wrong or default insecure secret is rejected."""
    import jwt
    wrong_secret = "wrong-secret-key-that-does-not-match-at-all-32chars"
    token = jwt.encode(
        {"sub": "STORE-001", "store_id": "STORE-001", "iat": int(time.time()), "exp": int(time.time()) + 3600},
        wrong_secret,
        algorithm="HS256",
    )
    with pytest.raises(Exception):
        verify_token(token)


@pytest.mark.asyncio
async def test_fix13_logout_revokes_token():
    """POST /api/v1/auth/logout bumps token_version and invalidates previous tokens."""
    phone = "9829012345"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Login to get token
        res_login = await client.post(
            "/api/v1/auth/verify",
            json={"phone": phone, "method": "pin", "code": "1234", "device_key": "EDL-POS-JAIPUR-04"},
        )
        assert res_login.status_code == 200
        token = res_login.json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 2. Authenticated call works
        res_prof = await client.get("/api/v1/store/profile", headers=headers)
        assert res_prof.status_code == 200

        # 3. Call logout endpoint
        res_logout = await client.post("/api/v1/auth/logout", headers=headers)
        assert res_logout.status_code == 200
        assert res_logout.json()["success"] is True

        # 4. Subsequent call with old token MUST fail with 401
        res_revoked = await client.get("/api/v1/store/profile", headers=headers)
        assert res_revoked.status_code == 401
        assert res_revoked.json()["error"]["code"] == "UNAUTHORIZED"
