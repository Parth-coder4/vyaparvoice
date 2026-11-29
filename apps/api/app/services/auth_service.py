import base64
import hashlib
import hmac
import json
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple

import aiosqlite
from pydantic import BaseModel, Field

from apps.api.app.core.config import settings
from apps.api.app.core.errors import VyaparAppException

# Demo Constants
DEMO_OTP = "1234"
OTP_RESEND_WINDOW_SEC = 30
DEFAULT_DEVICE_KEY = "EDL-POS-JAIPUR-04"
DEFAULT_STORE_ID = "STORE-001"
DEFAULT_COUNTER_LABEL = "Counter #1"
SESSION_EXPIRY_SECONDS = 30 * 24 * 3600  # 30 days offline session validity
AUTH_SECRET = getattr(settings, "SECRET_KEY", "vyaparvoice-pos-jaipur-secret-2026")

# In-memory rate limiting tracker for OTP sends: phone -> timestamp
_otp_send_tracker: Dict[str, float] = {}


# --- Pydantic Request / Response Models matching CONTRACTS v1.0 ---

class OtpSendRequest(BaseModel):
    phone: str = Field(..., description="10-digit registered mobile number or +91 format")
    channel: str = Field(..., description="whatsapp or sms")


class OtpSendResponse(BaseModel):
    sent: bool = True
    demo_hint: str = "Demo OTP: 1234 | Resend in 30s"
    resend_after_sec: int = 30


class AuthVerifyRequest(BaseModel):
    phone: str = Field(..., description="10-digit registered mobile number")
    method: str = Field(..., description="otp or pin")
    code: str = Field(..., description="4-digit OTP or 4-digit PIN")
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


# --- Helper Utilities ---

def normalize_phone(phone: str) -> str:
    """Normalizes phone number to 10 digits or cleaned format."""
    digits = re.sub(r"\D", "", phone)
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) > 10 and digits.startswith("0"):
        digits = digits[1:]
    return digits if digits else phone.strip()


def hash_pin_code(code: str) -> str:
    """Deterministic SHA-256 hash for offline counter PIN and OTPs."""
    return hashlib.sha256(code.encode("utf-8")).hexdigest()


def sign_session_token(payload: Dict[str, Any]) -> str:
    """
    Creates a signed bearer session token using HMAC-SHA256.
    Format: <base64url_json>.<hmac_sha256_hex>
    """
    json_bytes = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    encoded_payload = base64.urlsafe_b64encode(json_bytes).decode("utf-8").rstrip("=")
    signature = hmac.new(
        AUTH_SECRET.encode("utf-8"),
        encoded_payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{encoded_payload}.{signature}"


def verify_session_token(token: str) -> Dict[str, Any]:
    """
    Verifies the HMAC-SHA256 signature and returns the decoded token payload.
    Raises VyaparAppException(401) on invalid signature, tampering, or expiration.
    """
    if not token or "." not in token:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Invalid or missing bearer session token format",
            status_code=401,
        )

    parts = token.split(".")
    if len(parts) != 2:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Malformed bearer session token",
            status_code=401,
        )

    encoded_payload, signature = parts
    expected_sig = hmac.new(
        AUTH_SECRET.encode("utf-8"),
        encoded_payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(signature, expected_sig):
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Tampered or invalid session token signature",
            status_code=401,
        )

    # Decode payload
    try:
        # Add back base64 padding if needed
        padding = 4 - (len(encoded_payload) % 4)
        if padding != 4:
            padded = encoded_payload + ("=" * padding)
        else:
            padded = encoded_payload
        decoded_bytes = base64.urlsafe_b64decode(padded)
        payload = json.loads(decoded_bytes.decode("utf-8"))
    except Exception:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Corrupted session token payload",
            status_code=401,
        )

    # Check expiry
    exp = payload.get("exp")
    if exp and exp < time.time():
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Session token has expired",
            status_code=401,
        )

    return payload


# --- Core AuthService ---

class AuthService:
    def __init__(self, db: aiosqlite.Connection):
        self.db = db

    async def send_otp(self, req: OtpSendRequest) -> OtpSendResponse:
        """
        E1: POST /api/v1/auth/otp/send
        Generates WhatsApp or SMS OTP challenge with 30s resend window.
        Always accepts demo OTP 1234 offline.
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
        last_sent = _otp_send_tracker.get(phone)
        if last_sent is not None:
            elapsed = now - last_sent
            if elapsed < OTP_RESEND_WINDOW_SEC:
                remaining = int(OTP_RESEND_WINDOW_SEC - elapsed)
                raise VyaparAppException(
                    code="OTP_RESEND_COOLDOWN",
                    message=f"Please wait {remaining}s before requesting a new OTP on {channel.upper()}.",
                    status_code=429,
                )

        _otp_send_tracker[phone] = now

        # Compute expiration (10 minutes)
        expires_at = datetime.fromtimestamp(now + 600, tz=timezone.utc).isoformat()
        otp_hash = hash_pin_code(DEMO_OTP)

        # Store or replace challenge in SQLite
        await self.db.execute(
            """
            INSERT OR REPLACE INTO otp_challenges (phone, otp_hash, channel, expires_at, verified)
            VALUES (?, ?, ?, ?, ?)
            """,
            (phone, otp_hash, channel, expires_at, 0),
        )
        await self.db.commit()

        return OtpSendResponse(
            sent=True,
            demo_hint="Demo OTP: 1234 | Resend in 30s",
            resend_after_sec=OTP_RESEND_WINDOW_SEC,
        )

    async def verify_auth(self, req: AuthVerifyRequest) -> AuthSessionResponse:
        """
        E2: POST /api/v1/auth/verify
        Verifies either:
        - WhatsApp / SMS OTP (accepting demo OTP 1234 offline)
        - 4-Digit Offline Counter PIN against stores.pin_hash in SQLite
        Returns signed bearer session token.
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

        if not code or len(code) != 4 or not code.isdigit():
            raise VyaparAppException(
                code="INVALID_CODE_FORMAT",
                message="Code must be exactly 4 numeric digits.",
                status_code=400,
            )

        # 1. Verification by OTP
        if method == "otp":
            # Check demo OTP or SQLite challenge
            if code == DEMO_OTP:
                is_valid = True
            else:
                async with self.db.execute(
                    "SELECT otp_hash, expires_at FROM otp_challenges WHERE phone = ?",
                    (phone,),
                ) as cursor:
                    row = await cursor.fetchone()
                    if row and row["otp_hash"] == hash_pin_code(code):
                        is_valid = True
                    else:
                        is_valid = False

            if not is_valid:
                raise VyaparAppException(
                    code="INVALID_OTP",
                    message="Invalid or expired OTP code. Use demo OTP 1234.",
                    status_code=401,
                )

            # Mark challenge verified in SQLite
            await self.db.execute(
                "UPDATE otp_challenges SET verified = 1 WHERE phone = ?",
                (phone,),
            )
            await self.db.commit()

        # 2. Verification by 4-Digit Offline PIN
        elif method == "pin":
            code_hash = hash_pin_code(code)
            
            # Look up store by owner_phone or device_key or ID
            async with self.db.execute(
                """
                SELECT id, pin_hash, shop_name, city, device_key, active_mode
                FROM stores
                WHERE owner_phone = ? OR device_key = ? OR id = ?
                LIMIT 1
                """,
                (phone, device_key, DEFAULT_STORE_ID),
            ) as cursor:
                store_row = await cursor.fetchone()

            if not store_row:
                # Check if any store exists in SQLite
                async with self.db.execute("SELECT id, pin_hash FROM stores LIMIT 1") as cursor:
                    store_row = await cursor.fetchone()

            if not store_row:
                # If no store exists at all, compare against default demo pin
                if code != DEMO_OTP:
                    raise VyaparAppException(
                        code="INVALID_PIN",
                        message="Invalid 4-digit offline counter PIN.",
                        status_code=401,
                    )
            else:
                expected_pin_hash = store_row["pin_hash"]
                if not expected_pin_hash:
                    expected_pin_hash = hash_pin_code(DEMO_OTP)

                if code_hash != expected_pin_hash:
                    raise VyaparAppException(
                        code="INVALID_PIN",
                        message="Invalid 4-digit offline counter PIN.",
                        status_code=401,
                    )

        # Retrieve or construct store session
        async with self.db.execute(
            """
            SELECT id, shop_name, city, device_key, active_mode, gstin
            FROM stores
            WHERE owner_phone = ? OR device_key = ? OR id = ?
            LIMIT 1
            """,
            (phone, device_key, DEFAULT_STORE_ID),
        ) as cursor:
            store = await cursor.fetchone()

        if store:
            store_id = store["id"]
            shop_name = store["shop_name"]
            city = store["city"]
            dev_key = store["device_key"] or device_key
            active_mode = store["active_mode"] or "kirana"
            setup_complete = bool(shop_name and city and len(shop_name.strip()) > 0)
        else:
            store_id = DEFAULT_STORE_ID
            shop_name = "Shree Ganesh Retail and Medical"
            city = "Jaipur"
            dev_key = device_key
            active_mode = "kirana"
            setup_complete = True

        # Generate signed bearer session token
        now_ts = int(time.time())
        token_payload = {
            "sub": store_id,
            "store_id": store_id,
            "phone": phone,
            "device_key": dev_key,
            "iat": now_ts,
            "exp": now_ts + SESSION_EXPIRY_SECONDS,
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

    async def get_store_profile(self, store_id: str) -> StoreProfile:
        """
        E4: GET /api/v1/store/profile
        Fetches store profile matching CONTRACTS.StoreProfile.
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
            # Fallback to first store if store_id not matched
            async with self.db.execute(
                """
                SELECT id, shop_name, city, device_key, active_mode, gstin, fssai_no,
                       drug_license_no, bis_id, bt_printer_enabled, bt_scale_enabled
                FROM stores
                LIMIT 1
                """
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
        async with self.db.execute("SELECT id FROM stores WHERE id = ?", (store_id,)) as cursor:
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
            # Create new store
            now_iso = datetime.now(timezone.utc).isoformat()
            default_pin_hash = pin_hash_update or hash_pin_code(DEMO_OTP)
            await self.db.execute(
                """
                INSERT INTO stores (
                    id, shop_name, city, device_key, active_mode, gstin, fssai_no,
                    drug_license_no, bis_id, bt_printer_enabled, bt_scale_enabled,
                    pin_hash, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    default_pin_hash,
                    now_iso,
                ),
            )

        await self.db.commit()
        return await self.get_store_profile(store_id)
