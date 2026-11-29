from typing import Optional
import aiosqlite
from fastapi import APIRouter, Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.app.core.database import get_db
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.services.auth_service import (
    AuthService,
    AuthVerifyRequest,
    AuthSessionResponse,
    OtpSendRequest,
    OtpSendResponse,
    StoreProfile,
    StoreSetupRequest,
    verify_session_token,
    DEFAULT_STORE_ID,
)

router = APIRouter(tags=["auth", "store"])
security = HTTPBearer(auto_error=False)


async def get_current_store_id(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> str:
    """Extracts and verifies store_id from bearer session token."""
    if credentials is None or not credentials.credentials:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Missing bearer session token in Authorization header",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    payload = verify_session_token(credentials.credentials)
    store_id = payload.get("store_id") or payload.get("sub") or DEFAULT_STORE_ID
    return store_id


@router.post(
    "/api/v1/auth/otp/send",
    response_model=OtpSendResponse,
    summary="E1: Request WhatsApp or SMS OTP challenge",
)
async def send_otp(
    req: OtpSendRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> OtpSendResponse:
    """
    E1: POST /api/v1/auth/otp/send
    Public endpoint. Triggers WhatsApp or SMS OTP dispatch with 30s resend window.
    Accepts demo OTP 1234 offline.
    """
    service = AuthService(db)
    return await service.send_otp(req)


@router.post(
    "/api/v1/auth/verify",
    response_model=AuthSessionResponse,
    summary="E2: Verify OTP or 4-Digit Offline PIN",
)
async def verify_auth(
    req: AuthVerifyRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> AuthSessionResponse:
    """
    E2: POST /api/v1/auth/verify
    Public endpoint. Verifies demo OTP 1234 or offline counter PIN against SQLite stores.pin_hash.
    Returns signed HMAC-SHA256 bearer session token.
    """
    service = AuthService(db)
    return await service.verify_auth(req)


@router.post(
    "/api/v1/store/setup",
    response_model=StoreProfile,
    summary="E3: Configure or update Store Setup Profile and Compliance",
)
async def setup_store(
    req: StoreSetupRequest,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> StoreProfile:
    """
    E3: POST /api/v1/store/setup
    Protected endpoint (bearer token). Saves shop identity, primary trade mode,
    GSTIN, FSSAI, Drug License, BIS ID, and Bluetooth hardware preferences.
    """
    service = AuthService(db)
    return await service.update_store_setup(store_id, req)


@router.get(
    "/api/v1/store/profile",
    response_model=StoreProfile,
    summary="E4: Fetch Store Profile and Hardware Settings",
)
async def get_store_profile(
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> StoreProfile:
    """
    E4: GET /api/v1/store/profile
    Protected endpoint (bearer token). Returns current store profile.
    """
    service = AuthService(db)
    return await service.get_store_profile(store_id)
