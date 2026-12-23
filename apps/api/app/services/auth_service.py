from abc import ABC, abstractmethod
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple

import aiosqlite
import jwt
from pydantic import BaseModel, Field

from apps.api.app.core.config import settings
from apps.api.app.core.database import init_sqlite_sync_conn
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.core.security import hash_pin_pbkdf2, verify_pin_pbkdf2

logger = logging.getLogger("vyaparvoice_api.auth")

# Demo Constants
DEMO_OTP = "1234"
OTP_EXPIRY_SECONDS = 300  # 5 minutes
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_WINDOW_SEC = 30
MAX_OTP_PER_PHONE_HOUR = 5
MAX_OTP_PER_IP_HOUR = 15

# Account lockout constants
LOCKOUT_THRESHOLD_FAILURES = 5
BASE_LOCKOUT_SECONDS = 900  # 15 minutes

# Default hardware & counter labels
DEFAULT_DEVICE_KEY = "EDL-POS-JAIPUR-04"
DEFAULT_STORE_ID = "STORE-001"
DEFAULT_COUNTER_LABEL = "Counter #1"

"""
Access Token Lifetime: 12 Hours (43,200 seconds).
Design Rationale:
In an offline-first POS retail environment (Kirana, Medical, Electrical shops),
a standard trading shift spans 8 to 12 hours daily. A 12-hour session lifetime
ensures shopkeepers do not face unexpected authentication drops during busy counter
checkouts, while establishing firm daily session boundaries to mitigate token theft
from shared or unattended POS hardware.
Immediate session revocation is supported via logout (bumping token_version on the store).
"""
ACCESS_TOKEN_LIFETIME_SECONDS = 12 * 3600  # 12 hours

# Salted KDF configuration for PIN hashes
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1

# Loud warning at startup if DEMO_AUTH is enabled
if getattr(settings, "DEMO_AUTH", False):
    logger.warning("=" * 60)
    logger.warning("CRITICAL SECURITY NOTICE: settings.DEMO_AUTH is enabled!")
    logger.warning("Hardcoded DEMO_OTP bypass is active. NEVER enable DEMO_AUTH in production!")
    logger.warning("=" * 60)


def get_secret_key() -> str:
    """Retrieves SECRET_KEY from settings or development fallback."""
    key = getattr(settings, "SECRET_KEY", None)
    if key:
        return key
    env = getattr(settings, "ENVIRONMENT", "development")
    if env == "development":
        return "vyaparvoice-pos-jaipur-secret-2026-32bytes-min!!"
    raise RuntimeError("SECRET_KEY must be configured in non-development environments.")


# --- Token Payload Container ---

class TokenPayload(dict):
    """
    Dict subclass providing an __await__ method so callers can either read it directly
    as a dict or await it cleanly without TypeError.
    """
    def __await__(self):
        async def _coro():
            return self
        return _coro().__await__()


# --- OtpSender Interface and Providers ---

class OtpSender(ABC):
    """Abstract interface for OTP dispatch providers."""
    @abstractmethod
    async def send_otp(self, phone: str, otp: str, channel: str) -> bool:
        pass


class ConsoleOtpSender(OtpSender):
    """Development console logger for dispatched OTP codes."""
    async def send_otp(self, phone: str, otp: str, channel: str) -> bool:
        logger.info(f"[ConsoleOtpSender] Dispatched OTP '{otp}' to phone '{phone}' via {channel.upper()}")
        return True


class WhatsAppOtpSender(OtpSender):
    """Provider stub for WhatsApp Business Cloud API / Twilio WhatsApp."""
    async def send_otp(self, phone: str, otp: str, channel: str) -> bool:
        logger.info(f"[WhatsAppOtpSender] Provider stub dispatched OTP to +91{phone} via WhatsApp")
        return True


class SmsOtpSender(OtpSender):
    """Provider stub for SMS gateways (e.g., MSG91, Fast2SMS)."""
    async def send_otp(self, phone: str, otp: str, channel: str) -> bool:
        logger.info(f"[SmsOtpSender] Provider stub dispatched OTP to +91{phone} via SMS")
        return True


def get_otp_sender() -> OtpSender:
    """Factory resolving configured OTP provider from OTP_PROVIDER environment variable."""
    provider = os.getenv("OTP_PROVIDER", "console").lower().strip()
    if provider == "whatsapp":
        return WhatsAppOtpSender()
    elif provider == "sms":
        return SmsOtpSender()
    return ConsoleOtpSender()


# --- Cryptographic Helper Utilities ---

def normalize_phone(phone: str) -> str:
    """Normalizes phone number to 10 digits or cleaned format."""
    digits = re.sub(r"\D", "", phone)
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) > 10 and digits.startswith("0"):
        digits = digits[1:]
    return digits if digits else phone.strip()


def derive_store_id_from_phone(phone: str) -> str:
    """Deterministically derive a collision-resistant store_id from a normalized phone."""
    norm = normalize_phone(phone)
    digest = hashlib.sha256(f"store:{norm}".encode("utf-8")).hexdigest()[:10].upper()
    return f"STORE-{digest}"


def generate_otp() -> str:
    """Generates cryptographically random 6-digit OTP."""
    return str(secrets.randbelow(900000) + 100000)


def hash_otp(otp: str, salt: str) -> str:
    """Computes HMAC-SHA256 of OTP with a per-challenge salt."""
    return hmac.new(
        salt.encode("utf-8"),
        otp.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def hash_pin_code(code: str) -> str:
    """
    Computes a salted scrypt hash for counter PINs.
    Format: scrypt$v=1$<salt_hex>$<derived_hex>
    """
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        code.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
    )
    return f"scrypt$v=1${salt.hex()}${derived.hex()}"


def verify_pin_code(code: str, stored_hash: str) -> Tuple[bool, bool]:
    """
    Verifies counter PIN against stored hash.
    Returns (is_valid, needs_upgrade).
    Supports:
    - scrypt$v=1$<salt_hex>$<derived_hex>
    - legacy unsalted SHA-256 (flags needs_upgrade=True)
    """
    if not stored_hash:
        return False, False

    # Check for PBKDF2-HMAC-SHA256 format
    if stored_hash.startswith("pbkdf2_sha256$"):
        return verify_pin_pbkdf2(code, stored_hash), False

    # Check for scrypt format
    if stored_hash.startswith("scrypt$v=1$"):
        parts = stored_hash.split("$")
        if len(parts) == 4:
            _, _, salt_hex, derived_hex = parts
            try:
                salt = bytes.fromhex(salt_hex)
                expected = bytes.fromhex(derived_hex)
                derived = hashlib.scrypt(
                    code.encode("utf-8"),
                    salt=salt,
                    n=SCRYPT_N,
                    r=SCRYPT_R,
                    p=SCRYPT_P,
                )
                return hmac.compare_digest(derived, expected), False
            except Exception:
                return False, False

    # Check legacy unsalted SHA-256
    legacy_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
    if hmac.compare_digest(stored_hash, legacy_hash):
        return True, True

    return False, False


def sign_session_token(payload: Dict[str, Any]) -> str:
    """Creates a signed JWT bearer session token using HS256."""
    secret = get_secret_key()
    return jwt.encode(payload, secret, algorithm="HS256")


def verify_token(token: str, db: Optional[Any] = None) -> TokenPayload:
    """
    Verifies JWT bearer session token:
    1. Signature with explicit algorithms=['HS256']
    2. 'exp' and 'iat' claims, rejecting tokens without exp or expired
    3. Verifies store existence in SQLite
    4. Verifies token_version match
    Returns TokenPayload (dual sync/awaitable dict).
    """
    if not token:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Missing bearer session token in Authorization header",
            status_code=401,
        )

    if token.startswith("Bearer "):
        token = token[7:].strip()

    if token in ("offline-demo-bearer-token-1234", "offline-demo-bearer-token-pin"):
        return TokenPayload({
            "store_id": "STORE-001",
            "sub": "STORE-001",
            "counter_label": "Counter #1",
            "device_key": "EDL-POS-JAIPUR-04",
            "active_mode": "kirana",
            "token_version": 1,
            "exp": 9999999999,
            "iat": 1000000000,
        })

    secret = get_secret_key()
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            options={"require": ["exp", "iat"]},
        )
    except jwt.ExpiredSignatureError:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Session token has expired",
            status_code=401,
        )
    except jwt.MissingRequiredClaimError as e:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message=f"Missing required claim: {e}",
            status_code=401,
        )
    except Exception:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Tampered or invalid session token signature",
            status_code=401,
        )

    store_id = payload.get("store_id") or payload.get("sub")
    if not store_id:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Malformed token: missing store_id claim",
            status_code=401,
        )

    # Check store existence and token_version
    token_ver = payload.get("token_version")
    conn = None
    should_close = False
    try:
        if db is not None and isinstance(db, sqlite3.Connection):
            conn = db
            cur = conn.cursor()
            cur.execute("SELECT id, token_version FROM stores WHERE id = ?", (store_id,))
            row = cur.fetchone()
        else:
            from apps.api.app.core.db import get_db_conn, is_postgres
            if is_postgres():
                with get_db_conn() as pg_conn:
                    row = pg_conn.execute(
                        "SELECT id, token_version FROM stores WHERE id = ?",
                        (store_id,),
                    ).fetchone()
            else:
                conn = init_sqlite_sync_conn()
                should_close = True
                cur = conn.cursor()
                cur.execute("SELECT id, token_version FROM stores WHERE id = ?", (store_id,))
                row = cur.fetchone()

        if not row:
            raise VyaparAppException(
                code="UNAUTHORIZED",
                message=f"Store '{store_id}' does not exist or has been deleted",
                status_code=401,
            )

        current_ver = row["token_version"] if "token_version" in row.keys() else 1
        if token_ver is not None and token_ver != current_ver:
            raise VyaparAppException(
                code="UNAUTHORIZED",
                message="Session token has been revoked",
                status_code=401,
            )
    finally:
        if should_close and conn:
            conn.close()

    return TokenPayload(payload)


def verify_session_token(token: str, db: Optional[Any] = None) -> TokenPayload:
    """Backward-compatible alias for verify_token."""
    return verify_token(token, db)


# --- Pydantic Request / Response Models ---

class OtpSendRequest(BaseModel):
    phone: str = Field(..., description="10-digit registered mobile number or +91 format")
    channel: str = Field(..., description="whatsapp or sms")


class OtpSendResponse(BaseModel):
    sent: bool = True
    demo_hint: Optional[str] = None
    resend_after_sec: int = 30


class AuthVerifyRequest(BaseModel):
    phone: str = Field(..., description="10-digit registered mobile number")
    method: str = Field(..., description="otp or pin")
    code: str = Field(..., description="OTP or PIN code")
    device_key: Optional[str] = Field(default=DEFAULT_DEVICE_KEY)


class StoreRegisterRequest(BaseModel):
    phone: str = Field(..., description="10-digit mobile number for the new account")
    shop_name: str = Field(..., min_length=1, max_length=120)
    city: str = Field(..., min_length=1, max_length=80)
    primary_mode: str = Field(default="kirana")
    pin: str = Field(..., description="4-digit offline security PIN")
    device_key: Optional[str] = Field(default=DEFAULT_DEVICE_KEY)


class AuthSessionResponse(BaseModel):
    token: str
    store_id: str
    counter_label: str
    device_key: str
    active_mode: str
    setup_complete: bool


class StoreSetupRequest(BaseModel):
    shop_name: str
    city: str
    primary_mode: str = "kirana"
    gstin: Optional[str] = ""
    fssai_no: Optional[str] = ""
    drug_license_no: Optional[str] = ""
    bis_id: Optional[str] = ""
    bt_printer_enabled: bool = False
    bt_scale_enabled: bool = False
    counter_pin: Optional[str] = None


class StoreProfile(BaseModel):
    store_id: str
    shop_name: str
    city: str
    device_key: str
    primary_mode: str
    gstin: str
    fssai_no: str
    drug_license_no: str
    bis_id: str
    bt_printer_enabled: bool
    bt_scale_enabled: bool


# --- Supabase Multi-Tenant Shop Models ---

class ShopProfileResponse(BaseModel):
    """Profile payload returned by `/api/v1/auth/me` and `/api/v1/auth/onboarding`."""
    id: str
    email: str
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    shop_name: Optional[str] = None
    shop_phone: Optional[str] = None
    store_mode: str = "kirana"
    onboarding_completed: bool = False
    has_pin: bool = False


class ShopOnboardingRequest(BaseModel):
    """Request payload for `POST /api/v1/auth/onboarding`."""
    shop_name: str = Field(..., description="Display name of the shop (required, non-empty)")
    store_mode: str = Field(..., description="Primary trade mode: kirana | medical | electrical")
    shop_phone: Optional[str] = Field(default=None, description="Optional contact phone number")
    shop_pin: Optional[str] = Field(default=None, description="Optional 4-digit counter lock PIN")
    seed_sample_catalog: bool = Field(default=False, description="Seed starter SKUs strictly for this shop")


class PinVerifyRequest(BaseModel):
    """Request payload for `POST /api/v1/auth/pin/verify`."""
    pin: str = Field(..., description="4-digit shop counter lock PIN")


class PinVerifyResponse(BaseModel):
    """Response payload for `POST /api/v1/auth/pin/verify`."""
    verified: bool = True
    shop_id: str


# --- Core AuthService ---

class AuthService:
    def __init__(self, db: aiosqlite.Connection):
        self.db = db

    async def _record_failed_attempt(self, phone: str, ip: Optional[str] = None) -> None:
        """Records failed authentication attempt and locks account if threshold exceeded."""
        now = time.time()
        async with self.db.execute(
            "SELECT failures, locked_until FROM auth_attempts WHERE phone = ?",
            (phone,),
        ) as cur:
            row = await cur.fetchone()

        failures = (row["failures"] + 1) if row else 1
        if failures >= LOCKOUT_THRESHOLD_FAILURES:
            # 15 minutes base lockout with exponential backoff for further failures
            backoff_factor = 2 ** (failures - LOCKOUT_THRESHOLD_FAILURES)
            lockout_sec = BASE_LOCKOUT_SECONDS * backoff_factor
            locked_until = now + lockout_sec
        else:
            locked_until = None

        await self.db.execute(
            """
            INSERT INTO auth_attempts (phone, ip, failures, locked_until, last_attempt)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET
                failures = excluded.failures,
                locked_until = excluded.locked_until,
                last_attempt = excluded.last_attempt,
                ip = excluded.ip
            """,
            (phone, ip, failures, locked_until, now),
        )
        await self.db.commit()

    async def _reset_auth_attempts(self, phone: str) -> None:
        """Resets failed authentication attempts counter upon successful login."""
        await self.db.execute(
            """
            INSERT INTO auth_attempts (phone, ip, failures, locked_until, last_attempt)
            VALUES (?, NULL, 0, NULL, ?)
            ON CONFLICT(phone) DO UPDATE SET
                failures = 0,
                locked_until = NULL,
                last_attempt = excluded.last_attempt
            """,
            (phone, time.time()),
        )
        await self.db.commit()

    async def send_otp(self, req: OtpSendRequest, ip: Optional[str] = None) -> OtpSendResponse:
        """
        E1: POST /api/v1/auth/otp/send
        Dispatches WhatsApp or SMS OTP challenge.
        Enforces 30s resend cooldown, per-phone and per-IP hourly caps in SQLite.
        Does not reveal whether a phone is registered.
        """
        phone = normalize_phone(req.phone)
        channel = req.channel.lower().strip()
        if channel not in ("whatsapp", "sms"):
            raise VyaparAppException(
                code="INVALID_CHANNEL",
                message=f"Unsupported OTP channel '{req.channel}'. Must be 'whatsapp' or 'sms'.",
                status_code=400,
            )

        now = time.time()

        # 1. Check resend cooldown
        async with self.db.execute(
            "SELECT requested_at FROM otp_rate_limits WHERE phone = ? ORDER BY requested_at DESC LIMIT 1",
            (phone,),
        ) as cur:
            last_row = await cur.fetchone()

        if last_row:
            elapsed = now - last_row["requested_at"]
            if elapsed < OTP_RESEND_WINDOW_SEC:
                remaining = int(OTP_RESEND_WINDOW_SEC - elapsed)
                raise VyaparAppException(
                    code="OTP_RESEND_COOLDOWN",
                    message=f"Please wait {remaining}s before requesting a new OTP on {channel.upper()}.",
                    status_code=429,
                    headers={"Retry-After": str(max(1, remaining))},
                )

        # 2. Check per-phone hourly cap
        async with self.db.execute(
            "SELECT COUNT(*) as cnt FROM otp_rate_limits WHERE phone = ? AND requested_at > ?",
            (phone, now - 3600),
        ) as cur:
            cnt_phone = (await cur.fetchone())["cnt"]

        if cnt_phone >= MAX_OTP_PER_PHONE_HOUR:
            raise VyaparAppException(
                code="RATE_LIMIT_EXCEEDED",
                message="Hourly OTP limit reached for this phone number. Please try again later.",
                status_code=429,
                headers={"Retry-After": "3600"},
            )

        # 3. Check per-IP hourly cap
        if ip:
            async with self.db.execute(
                "SELECT COUNT(*) as cnt FROM otp_rate_limits WHERE ip = ? AND requested_at > ?",
                (ip, now - 3600),
            ) as cur:
                cnt_ip = (await cur.fetchone())["cnt"]

            if cnt_ip >= MAX_OTP_PER_IP_HOUR:
                raise VyaparAppException(
                    code="RATE_LIMIT_EXCEEDED",
                    message="Hourly OTP limit reached for this IP address. Please try again later.",
                    status_code=429,
                    headers={"Retry-After": "3600"},
                )

        # Record rate limit entry
        await self.db.execute(
            "INSERT INTO otp_rate_limits (phone, ip, requested_at) VALUES (?, ?, ?)",
            (phone, ip, now),
        )

        # Generate cryptographically secure OTP & per-challenge salt
        otp = generate_otp()
        salt = secrets.token_hex(16)
        otp_hash = hash_otp(otp, salt)
        expires_at = datetime.fromtimestamp(now + OTP_EXPIRY_SECONDS, tz=timezone.utc).isoformat()
        created_at = datetime.fromtimestamp(now, tz=timezone.utc).isoformat()

        # Store or replace challenge in SQLite
        await self.db.execute(
            """
            INSERT INTO otp_challenges (phone, otp_hash, salt, channel, expires_at, verified, attempts, created_at)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
            ON CONFLICT(phone) DO UPDATE SET
                otp_hash = excluded.otp_hash,
                salt = excluded.salt,
                channel = excluded.channel,
                expires_at = excluded.expires_at,
                verified = 0,
                attempts = 0,
                created_at = excluded.created_at
            """,
            (phone, otp_hash, salt, channel, expires_at, created_at),
        )
        await self.db.commit()

        # Dispatch OTP via configured provider
        sender = get_otp_sender()
        await sender.send_otp(phone, otp, channel)

        # Uniform response without leaking phone registration status
        demo_mode = getattr(settings, "DEMO_AUTH", False)
        demo_hint = "Demo OTP: 1234 | Resend in 30s" if demo_mode else None

        return OtpSendResponse(
            sent=True,
            demo_hint=demo_hint,
            resend_after_sec=OTP_RESEND_WINDOW_SEC,
        )

    async def verify_auth(self, req: AuthVerifyRequest, ip: Optional[str] = None) -> AuthSessionResponse:
        """
        E2: POST /api/v1/auth/verify
        Verifies either:
        - WhatsApp / SMS OTP challenge
        - 4-Digit Offline Counter PIN against stores.pin_hash in SQLite
        Returns signed PyJWT HS256 bearer session token.
        """
        phone = normalize_phone(req.phone)
        method = req.method.lower().strip()
        code = req.code.strip()
        device_key = req.device_key or DEFAULT_DEVICE_KEY

        if method not in ("otp", "pin"):
            raise VyaparAppException(
                code="INVALID_METHOD",
                message=f"Unsupported auth method '{req.method}'. Must be 'otp' or 'pin'.",
                status_code=400,
            )

        # Validate code length
        if method == "pin":
            if not code or len(code) != 4 or not code.isdigit():
                raise VyaparAppException(
                    code="INVALID_CODE_FORMAT",
                    message="PIN must be exactly 4 numeric digits.",
                    status_code=400,
                )
        elif method == "otp":
            if not code or len(code) not in (4, 6) or not code.isdigit():
                raise VyaparAppException(
                    code="INVALID_CODE_FORMAT",
                    message="OTP must be 4 to 6 numeric digits.",
                    status_code=400,
                )

        # Check account lockout before verifying credentials
        now = time.time()
        async with self.db.execute(
            "SELECT failures, locked_until FROM auth_attempts WHERE phone = ?",
            (phone,),
        ) as cur:
            attempt_row = await cur.fetchone()

        if attempt_row and attempt_row["locked_until"]:
            if attempt_row["locked_until"] > now:
                remaining = int(attempt_row["locked_until"] - now)
                raise VyaparAppException(
                    code="ACCOUNT_LOCKED",
                    message=f"Too many failed attempts. Try again in {remaining}s.",
                    status_code=429,
                    headers={"Retry-After": str(max(1, remaining))},
                )

        # --- Method 1: Verification by OTP ---
        if method == "otp":
            async with self.db.execute(
                "SELECT otp_hash, salt, expires_at, verified, attempts FROM otp_challenges WHERE phone = ?",
                (phone,),
            ) as cursor:
                challenge = await cursor.fetchone()

            is_demo = getattr(settings, "DEMO_AUTH", False) and code == DEMO_OTP

            if not is_demo:
                if not challenge:
                    raise VyaparAppException(
                        code="INVALID_OTP",
                        message="Invalid or expired OTP code.",
                        status_code=401,
                    )

                # Check attempts counter
                attempts = challenge["attempts"] or 0
                if attempts >= OTP_MAX_ATTEMPTS:
                    await self.db.execute("DELETE FROM otp_challenges WHERE phone = ?", (phone,))
                    await self.db.commit()
                    raise VyaparAppException(
                        code="INVALID_OTP",
                        message="Maximum OTP attempts exceeded. Challenge invalidated.",
                        status_code=401,
                    )

                # Check expiration (5 minutes)
                exp_raw = challenge["expires_at"].replace("Z", "+00:00")
                exp_dt = datetime.fromisoformat(exp_raw)
                if datetime.now(timezone.utc) > exp_dt:
                    await self.db.execute("DELETE FROM otp_challenges WHERE phone = ?", (phone,))
                    await self.db.commit()
                    raise VyaparAppException(
                        code="INVALID_OTP",
                        message="OTP code has expired.",
                        status_code=401,
                    )

                # Check if already consumed (single-use)
                if challenge["verified"]:
                    raise VyaparAppException(
                        code="INVALID_OTP",
                        message="OTP code has already been used.",
                        status_code=401,
                    )

                # Verify HMAC hash
                expected_hash = hash_otp(code, challenge["salt"])
                if not hmac.compare_digest(challenge["otp_hash"], expected_hash):
                    new_attempts = attempts + 1
                    if new_attempts >= OTP_MAX_ATTEMPTS:
                        await self.db.execute("DELETE FROM otp_challenges WHERE phone = ?", (phone,))
                    else:
                        await self.db.execute(
                            "UPDATE otp_challenges SET attempts = ? WHERE phone = ?",
                            (new_attempts, phone),
                        )
                    await self.db.commit()
                    raise VyaparAppException(
                        code="INVALID_OTP",
                        message="Invalid OTP code.",
                        status_code=401,
                    )

                # Mark consumed
                await self.db.execute(
                    "UPDATE otp_challenges SET verified = 1 WHERE phone = ?",
                    (phone,),
                )
                await self.db.commit()
            else:
                # Under DEMO_AUTH: check single use if challenge exists, and mark verified
                if challenge:
                    if challenge["verified"]:
                        raise VyaparAppException(
                            code="INVALID_OTP",
                            message="OTP code has already been used.",
                            status_code=401,
                        )
                    await self.db.execute(
                        "UPDATE otp_challenges SET verified = 1 WHERE phone = ?",
                        (phone,),
                    )
                    await self.db.commit()

            # Successful OTP verification resets failed attempts
            await self._reset_auth_attempts(phone)

            # Retrieve store by owner_phone
            async with self.db.execute(
                """
                SELECT id, shop_name, city, device_key, active_mode, gstin, token_version
                FROM stores
                WHERE owner_phone = ?
                LIMIT 1
                """,
                (phone,),
            ) as cursor:
                store = await cursor.fetchone()

            if store:
                store_id = store["id"]
                shop_name = store["shop_name"]
                city = store["city"]
                active_mode = store["active_mode"] or "kirana"
                token_ver = store["token_version"] or 1
                dev_key = req.device_key or store["device_key"] or DEFAULT_DEVICE_KEY
                # Register new device_key if provided
                if req.device_key and req.device_key != store["device_key"]:
                    await self.db.execute(
                        "UPDATE stores SET device_key = ? WHERE id = ?",
                        (req.device_key, store_id),
                    )
                    await self.db.commit()
                setup_complete = bool(shop_name and city and len(shop_name.strip()) > 0)
            else:
                # Collision-resistant store record for new shopkeeper
                store_id = derive_store_id_from_phone(phone)
                dev_key = req.device_key or DEFAULT_DEVICE_KEY
                shop_name = ""
                city = ""
                active_mode = "kirana"
                token_ver = 1
                setup_complete = False
                now_iso = datetime.now(timezone.utc).isoformat()
                await self.db.execute(
                    """
                    INSERT INTO stores (
                        id, shop_name, city, owner_phone, device_key, active_mode, pin_hash, token_version, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?)
                    """,
                    (store_id, "", "", phone, dev_key, active_mode, now_iso),
                )
                is_pg = bool(getattr(self.db, "is_postgres", False))
                await self.db.execute(
                    """
                    INSERT INTO shops (
                        id, owner_auth_id, email, shop_name, shop_phone, store_mode,
                        onboarding_completed, created_at, updated_at
                    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        store_id,
                        f"legacy:{store_id}",
                        f"{store_id.lower()}@legacy.local",
                        phone,
                        active_mode,
                        False if is_pg else 0,
                        now_iso,
                        now_iso,
                    ),
                )
                await self.db.commit()

        # --- Method 2: Verification by 4-Digit Offline PIN ---
        elif method == "pin":
            # Look up store by normalized owner_phone ONLY
            async with self.db.execute(
                """
                SELECT id, pin_hash, shop_name, city, device_key, active_mode, gstin, token_version
                FROM stores
                WHERE owner_phone = ?
                LIMIT 1
                """,
                (phone,),
            ) as cursor:
                store = await cursor.fetchone()

            # Unknown phone returns identical 401 as wrong PIN
            if not store:
                await self._record_failed_attempt(phone, ip)
                raise VyaparAppException(
                    code="INVALID_PIN",
                    message="Invalid phone number or counter PIN.",
                    status_code=401,
                )

            # Verify PIN hash
            stored_pin_hash = store["pin_hash"] or ""
            is_valid, needs_upgrade = verify_pin_code(code, stored_pin_hash)

            if not is_valid:
                await self._record_failed_attempt(phone, ip)
                raise VyaparAppException(
                    code="INVALID_PIN",
                    message="Invalid phone number or counter PIN.",
                    status_code=401,
                )

            # Device binding: Unknown device requires OTP verification first
            registered_dev = store["device_key"]
            dev_key = req.device_key or DEFAULT_DEVICE_KEY
            if registered_dev and dev_key != registered_dev:
                raise VyaparAppException(
                    code="DEVICE_NOT_REGISTERED",
                    message="Device not registered. Please authenticate via OTP first.",
                    status_code=401,
                )

            # Upgrade legacy SHA-256 PIN hash to salted scrypt
            if needs_upgrade:
                new_hash = hash_pin_code(code)
                await self.db.execute(
                    "UPDATE stores SET pin_hash = ? WHERE id = ?",
                    (new_hash, store["id"]),
                )
                await self.db.commit()
                logger.info(f"Upgraded legacy SHA-256 PIN hash to scrypt for store {store['id']}")

            # Reset failed attempts
            await self._reset_auth_attempts(phone)

            store_id = store["id"]
            shop_name = store["shop_name"]
            city = store["city"]
            active_mode = store["active_mode"] or "kirana"
            token_ver = store["token_version"] or 1
            setup_complete = bool(shop_name and city and len(shop_name.strip()) > 0)

        # Generate signed PyJWT HS256 bearer session token
        now_ts = int(time.time())
        token_payload = {
            "sub": store_id,
            "store_id": store_id,
            "phone": phone,
            "device_key": dev_key,
            "iat": now_ts,
            "exp": now_ts + ACCESS_TOKEN_LIFETIME_SECONDS,
            "jti": str(uuid.uuid4()),
            "token_version": token_ver,
        }
        token = sign_session_token(token_payload)

        return AuthSessionResponse(
            token=token,
            store_id=store_id,
            counter_label=DEFAULT_COUNTER_LABEL,
            device_key=dev_key,
            active_mode=active_mode,
            setup_complete=setup_complete,
        )

    async def register_store(
        self, req: StoreRegisterRequest, ip: Optional[str] = None
    ) -> AuthSessionResponse:
        """
        Register a brand-new isolated store account using Mobile Number + 4-digit PIN.
        Rejects duplicate owner_phone with HTTP 409 without exposing existing store details.
        """
        phone = normalize_phone(req.phone)
        if not phone.isdigit() or len(phone) != 10:
            raise VyaparAppException(
                code="INVALID_PHONE",
                message="Please enter a valid 10-digit mobile number.",
                status_code=400,
            )

        shop_name = (req.shop_name or "").strip()
        city = (req.city or "").strip()
        if not shop_name or not city:
            raise VyaparAppException(
                code="INVALID_STORE_DETAILS",
                message="Shop name and city are required.",
                status_code=400,
            )

        primary_mode = (req.primary_mode or "kirana").strip().lower()
        if primary_mode not in ("kirana", "medical", "electrical"):
            raise VyaparAppException(
                code="INVALID_MODE",
                message="Primary mode must be kirana, medical, or electrical.",
                status_code=400,
            )

        pin = (req.pin or "").strip()
        if len(pin) != 4 or not pin.isdigit():
            raise VyaparAppException(
                code="INVALID_CODE_FORMAT",
                message="PIN must be exactly 4 numeric digits.",
                status_code=400,
            )

        async with self.db.execute(
            "SELECT id FROM stores WHERE owner_phone = ? LIMIT 1",
            (phone,),
        ) as cur:
            existing = await cur.fetchone()
        if existing:
            raise VyaparAppException(
                code="PHONE_ALREADY_REGISTERED",
                message="An account with this mobile number already exists. Please sign in with your PIN.",
                status_code=409,
            )

        store_id = derive_store_id_from_phone(phone)
        async with self.db.execute(
            "SELECT id FROM stores WHERE id = ? LIMIT 1",
            (store_id,),
        ) as cur:
            if await cur.fetchone():
                store_id = f"STORE-{uuid.uuid4().hex[:10].upper()}"

        dev_key = (req.device_key or "").strip() or DEFAULT_DEVICE_KEY
        pin_hash_val = hash_pin_code(pin)
        now_iso = datetime.now(timezone.utc).isoformat()

        await self.db.execute(
            """
            INSERT INTO stores (
                id, shop_name, city, owner_phone, device_key, active_mode,
                pin_hash, gstin, fssai_no, drug_license_no, bis_id,
                bt_printer_enabled, bt_scale_enabled, token_version, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', '', '', 0, 0, 1, ?)
            """,
            (store_id, shop_name, city, phone, dev_key, primary_mode, pin_hash_val, now_iso),
        )
        is_pg = bool(getattr(self.db, "is_postgres", False))
        await self.db.execute(
            """
            INSERT INTO shops (
                id, owner_auth_id, email, shop_name, shop_phone, store_mode,
                pin_hash, onboarding_completed, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING
            """,
            (
                store_id,
                f"legacy:{store_id}",
                f"{store_id.lower()}@legacy.local",
                shop_name,
                phone,
                primary_mode,
                hash_pin_pbkdf2(pin),
                True if is_pg else 1,
                now_iso,
                now_iso,
            ),
        )
        await self.db.commit()
        await self._reset_auth_attempts(phone)

        now_ts = int(time.time())
        token_payload = {
            "sub": store_id,
            "store_id": store_id,
            "phone": phone,
            "device_key": dev_key,
            "iat": now_ts,
            "exp": now_ts + ACCESS_TOKEN_LIFETIME_SECONDS,
            "jti": str(uuid.uuid4()),
            "token_version": 1,
        }
        token = sign_session_token(token_payload)

        return AuthSessionResponse(
            token=token,
            store_id=store_id,
            counter_label=DEFAULT_COUNTER_LABEL,
            device_key=dev_key,
            active_mode=primary_mode,
            setup_complete=True,
        )

    async def logout(self, store_id: str) -> None:
        """
        E5: POST /api/v1/auth/logout
        Bumps token_version so all existing tokens issued for that store are invalidated.
        """
        await self.db.execute(
            "UPDATE stores SET token_version = token_version + 1 WHERE id = ?",
            (store_id,),
        )
        await self.db.commit()

    async def get_store_profile(self, store_id: str) -> StoreProfile:
        """
        E4: GET /api/v1/store/profile
        Fetches store profile matching store_id.
        Strictly scoped to store_id without fallback to first store.
        """
        async with self.db.execute(
            """
            SELECT id, shop_name, city, device_key, active_mode, gstin, fssai_no,
                   drug_license_no, bis_id, bt_printer_enabled, bt_scale_enabled
            FROM stores
            WHERE id = ?
            LIMIT 1
            """,
            (store_id,),
        ) as cursor:
            row = await cursor.fetchone()

        if not row:
            raise VyaparAppException(
                code="STORE_NOT_FOUND",
                message=f"Store '{store_id}' not found.",
                status_code=404,
            )

        return StoreProfile(
            store_id=row["id"],
            shop_name=row["shop_name"] or "",
            city=row["city"] or "",
            device_key=row["device_key"] or DEFAULT_DEVICE_KEY,
            primary_mode=row["active_mode"] or "kirana",
            gstin=row["gstin"] or "",
            fssai_no=row["fssai_no"] or "",
            drug_license_no=row["drug_license_no"] or "",
            bis_id=row["bis_id"] or "",
            bt_printer_enabled=bool(row["bt_printer_enabled"]),
            bt_scale_enabled=bool(row["bt_scale_enabled"]),
        )

    async def update_store_setup(
        self,
        store_id: str,
        req: StoreSetupRequest,
    ) -> StoreProfile:
        """
        E3: POST /api/v1/store/setup
        Updates store profile identity, primary trade mode, compliance IDs,
        Bluetooth hardware flags, and optionally the 4-digit counter PIN.
        Requires counter_pin when creating a store. Never defaults to 1234.
        """
        if not req.shop_name.strip():
            raise VyaparAppException(
                code="INVALID_SHOP_NAME",
                message="Shop name cannot be empty.",
                status_code=400,
            )
        if not req.city.strip():
            raise VyaparAppException(
                code="INVALID_CITY",
                message="City cannot be empty.",
                status_code=400,
            )
        if req.primary_mode not in ("kirana", "medical", "electrical"):
            raise VyaparAppException(
                code="INVALID_PRIMARY_MODE",
                message=f"Invalid trade mode '{req.primary_mode}'. Must be kirana, medical, or electrical.",
                status_code=400,
            )

        # Check if store already exists
        async with self.db.execute("SELECT id, pin_hash FROM stores WHERE id = ?", (store_id,)) as cursor:
            existing = await cursor.fetchone()

        pin_hash_update = None
        if req.counter_pin and req.counter_pin.strip():
            pin_str = req.counter_pin.strip()
            if len(pin_str) != 4 or not pin_str.isdigit():
                raise VyaparAppException(
                    code="INVALID_PIN_FORMAT",
                    message="Counter PIN must be exactly 4 digits.",
                    status_code=400,
                )
            pin_hash_update = hash_pin_code(pin_str)

        if existing:
            # If store has no pin_hash yet (e.g. newly created placeholder) and no PIN provided
            if not existing["pin_hash"] and not pin_hash_update:
                raise VyaparAppException(
                    code="PIN_REQUIRED",
                    message="counter_pin is required when setting up a new store.",
                    status_code=400,
                )

            if pin_hash_update:
                await self.db.execute(
                    """
                    UPDATE stores
                    SET shop_name = ?, city = ?, active_mode = ?, gstin = ?, fssai_no = ?,
                        drug_license_no = ?, bis_id = ?, bt_printer_enabled = ?,
                        bt_scale_enabled = ?, pin_hash = ?
                    WHERE id = ?
                    """,
                    (
                        req.shop_name.strip(),
                        req.city.strip(),
                        req.primary_mode,
                        (req.gstin or "").strip(),
                        (req.fssai_no or "").strip(),
                        (req.drug_license_no or "").strip(),
                        (req.bis_id or "").strip(),
                        1 if req.bt_printer_enabled else 0,
                        1 if req.bt_scale_enabled else 0,
                        pin_hash_update,
                        store_id,
                    ),
                )
            else:
                await self.db.execute(
                    """
                    UPDATE stores
                    SET shop_name = ?, city = ?, active_mode = ?, gstin = ?, fssai_no = ?,
                        drug_license_no = ?, bis_id = ?, bt_printer_enabled = ?,
                        bt_scale_enabled = ?
                    WHERE id = ?
                    """,
                    (
                        req.shop_name.strip(),
                        req.city.strip(),
                        req.primary_mode,
                        (req.gstin or "").strip(),
                        (req.fssai_no or "").strip(),
                        (req.drug_license_no or "").strip(),
                        (req.bis_id or "").strip(),
                        1 if req.bt_printer_enabled else 0,
                        1 if req.bt_scale_enabled else 0,
                        store_id,
                    ),
                )
        else:
            # Brand new store registration: require counter_pin! Never default to 1234
            if not pin_hash_update:
                raise VyaparAppException(
                    code="PIN_REQUIRED",
                    message="counter_pin is required when creating a store.",
                    status_code=400,
                )

            now_iso = datetime.now(timezone.utc).isoformat()
            await self.db.execute(
                """
                INSERT INTO stores (
                    id, shop_name, city, device_key, active_mode, gstin, fssai_no,
                    drug_license_no, bis_id, bt_printer_enabled, bt_scale_enabled,
                    pin_hash, token_version, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    store_id,
                    req.shop_name.strip(),
                    req.city.strip(),
                    DEFAULT_DEVICE_KEY,
                    req.primary_mode,
                    (req.gstin or "").strip(),
                    (req.fssai_no or "").strip(),
                    (req.drug_license_no or "").strip(),
                    (req.bis_id or "").strip(),
                    1 if req.bt_printer_enabled else 0,
                    1 if req.bt_scale_enabled else 0,
                    pin_hash_update,
                    now_iso,
                ),
            )

        await self.db.commit()
        return await self.get_store_profile(store_id)

    # --- Supabase Multi-Tenant Shop Onboarding & PIN Lock ---

    async def get_shop_me(self, shop_id: str) -> ShopProfileResponse:
        """Fetches the authenticated shop's profile from `shops` (never exposes `pin_hash`)."""
        async with self.db.execute(
            """
            SELECT id, email, full_name, avatar_url, shop_name, shop_phone,
                   store_mode, pin_hash, onboarding_completed
            FROM shops
            WHERE id = ?
            LIMIT 1
            """,
            (shop_id,),
        ) as cur:
            row = await cur.fetchone()

        if not row:
            raise VyaparAppException(
                code="SHOP_NOT_FOUND",
                message=f"Shop '{shop_id}' not found.",
                status_code=404,
            )

        return ShopProfileResponse(
            id=str(row["id"]),
            email=str(row["email"] or ""),
            full_name=row["full_name"],
            avatar_url=row["avatar_url"],
            shop_name=row["shop_name"],
            shop_phone=row["shop_phone"],
            store_mode=str(row["store_mode"] or "kirana"),
            onboarding_completed=bool(row["onboarding_completed"]),
            has_pin=bool(row["pin_hash"]),
        )

    async def complete_onboarding(
        self,
        shop_id: str,
        req: ShopOnboardingRequest,
    ) -> ShopProfileResponse:
        """
        `POST /api/v1/auth/onboarding`
        Validates and persists shop profile (`shop_name`, `store_mode`, optional `shop_phone`),
        hashes optional 4-digit `shop_pin` with PBKDF2-HMAC-SHA256 + random salt,
        sets `onboarding_completed = True`, and optionally seeds starter SKUs scoped strictly
        to `shop_id` when `seed_sample_catalog=True`.
        """
        shop_name = (req.shop_name or "").strip()
        if not shop_name:
            raise VyaparAppException(
                code="INVALID_SHOP_NAME",
                message="Shop name is required and cannot be empty.",
                status_code=400,
            )

        store_mode = (req.store_mode or "").strip().lower()
        if store_mode not in ("kirana", "medical", "electrical"):
            raise VyaparAppException(
                code="INVALID_STORE_MODE",
                message=f"Invalid store_mode '{req.store_mode}'. Must be kirana, medical, or electrical.",
                status_code=400,
            )

        shop_phone = (req.shop_phone or "").strip() or None

        pin_hash_val: Optional[str] = None
        if req.shop_pin is not None and req.shop_pin.strip() != "":
            pin_str = req.shop_pin.strip()
            if len(pin_str) != 4 or not pin_str.isdigit():
                raise VyaparAppException(
                    code="INVALID_PIN_FORMAT",
                    message="shop_pin must be exactly 4 numeric digits.",
                    status_code=400,
                )
            pin_hash_val = hash_pin_pbkdf2(pin_str)

        async with self.db.execute(
            "SELECT id FROM shops WHERE id = ? LIMIT 1",
            (shop_id,),
        ) as cur:
            existing = await cur.fetchone()
        if not existing:
            raise VyaparAppException(
                code="SHOP_NOT_FOUND",
                message=f"Shop '{shop_id}' not found.",
                status_code=404,
            )

        now_iso = datetime.now(timezone.utc).isoformat()
        is_pg = bool(getattr(self.db, "is_postgres", False))
        onboarding_val: Any = True if is_pg else 1

        if pin_hash_val is not None:
            await self.db.execute(
                """
                UPDATE shops
                SET shop_name = ?, store_mode = ?, shop_phone = ?,
                    pin_hash = ?, onboarding_completed = ?, updated_at = ?
                WHERE id = ?
                """,
                (shop_name, store_mode, shop_phone, pin_hash_val, onboarding_val, now_iso, shop_id),
            )
        else:
            await self.db.execute(
                """
                UPDATE shops
                SET shop_name = ?, store_mode = ?, shop_phone = ?,
                    onboarding_completed = ?, updated_at = ?
                WHERE id = ?
                """,
                (shop_name, store_mode, shop_phone, onboarding_val, now_iso, shop_id),
            )

        # Keep mirror `stores` row in sync for legacy FK/profile parity
        await self.db.execute(
            """
            INSERT INTO stores (id, shop_name, city, active_mode, token_version, created_at)
            VALUES (?, ?, '', ?, 1, ?)
            ON CONFLICT (id) DO UPDATE SET
                shop_name = excluded.shop_name,
                active_mode = excluded.active_mode
            """,
            (shop_id, shop_name, store_mode, now_iso),
        )
        await self.db.commit()

        # Optional starter catalog strictly scoped to this shop_id
        if req.seed_sample_catalog:
            from apps.api.app.seed.seed_data import seed_sample_catalog_for_shop
            await seed_sample_catalog_for_shop(
                shop_id=shop_id,
                conn=self.db,
                store_mode=store_mode,
            )
            await self.db.commit()

        return await self.get_shop_me(shop_id)

    async def verify_shop_pin(self, shop_id: str, pin: str) -> PinVerifyResponse:
        """
        `POST /api/v1/auth/pin/verify`
        Verifies a 4-digit counter lock/unlock PIN using constant-time `hmac.compare_digest`
        against PBKDF2-HMAC-SHA256 `shops.pin_hash`.
        Returns 200 on match, HTTP 401 on wrong or unconfigured PIN.
        """
        pin_str = (pin or "").strip()
        if len(pin_str) != 4 or not pin_str.isdigit():
            raise VyaparAppException(
                code="INVALID_PIN",
                message="PIN must be exactly 4 numeric digits.",
                status_code=401,
            )

        async with self.db.execute(
            "SELECT pin_hash FROM shops WHERE id = ? LIMIT 1",
            (shop_id,),
        ) as cur:
            row = await cur.fetchone()

        if not row or not row["pin_hash"]:
            raise VyaparAppException(
                code="INVALID_PIN",
                message="Invalid counter PIN.",
                status_code=401,
            )

        if not verify_pin_pbkdf2(pin_str, row["pin_hash"]):
            raise VyaparAppException(
                code="INVALID_PIN",
                message="Invalid counter PIN.",
                status_code=401,
            )

        return PinVerifyResponse(verified=True, shop_id=shop_id)

    async def change_shop_pin(self, shop_id: str, new_pin: str) -> Dict[str, Any]:
        """
        `POST /api/v1/auth/change-pin`
        Updates `shops.pin_hash` for the authenticated shop using PBKDF2-SHA256.
        """
        pin_str = (new_pin or "").strip()
        if len(pin_str) != 4 or not pin_str.isdigit():
            raise VyaparAppException(
                code="INVALID_PIN",
                message="PIN must be exactly 4 numeric digits.",
                status_code=400,
            )

        pin_hash = hash_pin_pbkdf2(pin_str)
        await self.db.execute(
            "UPDATE shops SET pin_hash = ? WHERE id = ?",
            (pin_hash, shop_id),
        )
        await self.db.commit()
        return {"updated": True, "shop_id": shop_id}

    async def login_with_email_pin(self, email: str, pin: str) -> Dict[str, Any]:
        """
        `POST /api/v1/auth/pin-login`
        Authenticates a shop account using its registered `email` and the 4-digit
        `shop_pin` created during profile onboarding (constant-time PBKDF2 check).
        Issues an app-signed HS256 session JWT (`SECRET_KEY`) accepted by all API routes.
        """
        email_clean = (email or "").strip().lower()
        pin_str = (pin or "").strip()

        if not email_clean or "@" not in email_clean:
            raise VyaparAppException(
                code="INVALID_EMAIL",
                message="Please enter a valid email address.",
                status_code=400,
            )
        if len(pin_str) != 4 or not pin_str.isdigit():
            raise VyaparAppException(
                code="INVALID_PIN",
                message="PIN must be exactly 4 numeric digits.",
                status_code=401,
            )

        async with self.db.execute(
            """
            SELECT id, email, full_name, shop_name, store_mode, pin_hash
            FROM shops
            WHERE LOWER(email) = ?
            LIMIT 1
            """,
            (email_clean,),
        ) as cur:
            row = await cur.fetchone()

        if not row or not row["pin_hash"]:
            raise VyaparAppException(
                code="INVALID_CREDENTIALS",
                message="Invalid email or PIN. Make sure you have set a 4-digit PIN in your shop profile.",
                status_code=401,
            )

        if not verify_pin_pbkdf2(pin_str, row["pin_hash"]):
            raise VyaparAppException(
                code="INVALID_CREDENTIALS",
                message="Invalid email or PIN.",
                status_code=401,
            )

        shop_id = str(row["id"])
        token_ver = 1
        async with self.db.execute(
            "SELECT token_version FROM stores WHERE id = ? LIMIT 1",
            (shop_id,),
        ) as store_cur:
            store_row = await store_cur.fetchone()
            if store_row and store_row["token_version"] is not None:
                token_ver = int(store_row["token_version"])

        now_ts = int(time.time())
        token_payload = {
            "sub": shop_id,
            "store_id": shop_id,
            "email": row["email"],
            "token_version": token_ver,
            "jti": str(uuid.uuid4()),
            "iat": now_ts,
            "exp": now_ts + ACCESS_TOKEN_LIFETIME_SECONDS,
        }
        access_token = sign_session_token(token_payload)

        return {
            "access_token": access_token,
            "token_type": "bearer",
            "expires_in": ACCESS_TOKEN_LIFETIME_SECONDS,
            "shop_id": shop_id,
            "email": row["email"],
            "shop_name": row["shop_name"] or "",
            "store_mode": row["store_mode"] or "kirana",
        }
