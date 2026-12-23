from typing import Any, Optional
from fastapi import APIRouter, Depends, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.app.core.database import get_db
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.core.security import (
    CurrentShop,
    get_authenticated_shop,
    get_current_shop,
)
from apps.api.app.services.auth_service import (
    AuthService,
    AuthVerifyRequest,
    AuthSessionResponse,
    OtpSendRequest,
    OtpSendResponse,
    PinVerifyRequest,
    PinVerifyResponse,
    ShopOnboardingRequest,
    ShopProfileResponse,
    StoreProfile,
    StoreRegisterRequest,
    StoreSetupRequest,
    verify_token,
    verify_session_token,
    DEFAULT_STORE_ID,
)

router = APIRouter(tags=["auth", "store"])
security = HTTPBearer(auto_error=False)


def get_client_ip(request: Request) -> Optional[str]:
    """Extracts client IP address considering proxy headers."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host
    return None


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

    payload = verify_token(credentials.credentials)
    store_id = payload.get("store_id") or payload.get("sub")
    if not store_id:
        raise VyaparAppException(
            code="UNAUTHORIZED",
            message="Invalid session token: missing store identification",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    return store_id


@router.get(
    "/api/v1/auth/me",
    response_model=ShopProfileResponse,
    summary="Get authenticated shop profile (auto-provisions on first Supabase login)",
)
async def get_auth_me(
    current_shop: CurrentShop = Depends(get_authenticated_shop),
    db: Any = Depends(get_db),
) -> ShopProfileResponse:
    """
    Returns the authenticated shop profile (`id`, `email`, `full_name`, `avatar_url`,
    `shop_name`, `shop_phone`, `store_mode`, `onboarding_completed`, `has_pin`).
    Requires a valid Bearer token (401 when unauthenticated).
    """
    service = AuthService(db)
    return await service.get_shop_me(current_shop.id)


@router.post(
    "/api/v1/auth/onboarding",
    response_model=ShopProfileResponse,
    summary="Complete shop onboarding with name, mode, optional PIN and optional sample catalog",
)
async def complete_shop_onboarding(
    req: ShopOnboardingRequest,
    current_shop: CurrentShop = Depends(get_authenticated_shop),
    db: Any = Depends(get_db),
) -> ShopProfileResponse:
    """
    Updates shop profile (`shop_name`, `store_mode`, optional `shop_phone`,
    optional PBKDF2-hashed 4-digit `shop_pin`), sets `onboarding_completed = True`,
    and optionally seeds starter SKUs scoped strictly to this shop when
    `seed_sample_catalog=True`.
    """
    service = AuthService(db)
    return await service.complete_onboarding(current_shop.id, req)


@router.post(
    "/api/v1/auth/pin/verify",
    response_model=PinVerifyResponse,
    summary="Verify 4-digit shop counter lock PIN (constant-time PBKDF2)",
)
async def verify_shop_pin(
    req: PinVerifyRequest,
    current_shop: CurrentShop = Depends(get_authenticated_shop),
    db: Any = Depends(get_db),
) -> PinVerifyResponse:
    """
    Constant-time verification via `hmac.compare_digest` for counter lock/unlock.
    Returns 200 on match, 401 on wrong or unconfigured PIN.
    """
    service = AuthService(db)
    return await service.verify_shop_pin(current_shop.id, req.pin)


@router.post(
    "/api/v1/auth/change-pin",
    summary="Update the authenticated shop's 4-digit login/counter PIN",
)
async def change_shop_pin(
    request: Request,
    current_shop: CurrentShop = Depends(get_authenticated_shop),
    db: Any = Depends(get_db),
) -> dict:
    """
    Authenticated endpoint accepting `{ "new_pin": "1234" }` (or `{ "pin": "1234" }`).
    Hashes with PBKDF2-SHA256 and updates `shops.pin_hash`.
    """
    body = await request.json()
    new_pin = str(body.get("new_pin") or body.get("pin") or "").strip()
    service = AuthService(db)
    return await service.change_shop_pin(current_shop.id, new_pin)


@router.post(
    "/api/v1/auth/pin-login",
    summary="Login using registered shop email and 4-digit profile PIN",
)
async def pin_login(
    request: Request,
    db: Any = Depends(get_db),
) -> dict:
    """
    Unauthenticated login endpoint accepting `{ "email": "...", "pin": "1234" }`.
    Verifies the 4-digit PIN against `shops.pin_hash` (PBKDF2) and returns a
    signed HS256 bearer token accepted by all authenticated endpoints.
    """
    body = await request.json()
    email = str(body.get("email") or "").strip()
    pin = str(body.get("pin") or "").strip()
    service = AuthService(db)
    return await service.login_with_email_pin(email, pin)


@router.post(
    "/api/v1/auth/otp/send",
    response_model=OtpSendResponse,
    summary="E1: Request WhatsApp or SMS OTP challenge",
)
async def send_otp(
    req: OtpSendRequest,
    request: Request,
    db: Any = Depends(get_db),
) -> OtpSendResponse:
    """
    E1: POST /api/v1/auth/otp/send
    Public endpoint. Triggers WhatsApp or SMS OTP dispatch with 30s resend window
    and database-persisted per-phone and per-IP rate limiting.
    """
    client_ip = get_client_ip(request)
    service = AuthService(db)
    return await service.send_otp(req, ip=client_ip)


@router.post(
    "/api/v1/auth/verify",
    response_model=AuthSessionResponse,
    summary="E2: Verify OTP or 4-Digit Offline PIN",
)
async def verify_auth(
    req: AuthVerifyRequest,
    request: Request,
    db: Any = Depends(get_db),
) -> AuthSessionResponse:
    """
    E2: POST /api/v1/auth/verify
    Public endpoint. Verifies cryptographic OTP challenge or offline counter PIN
    with slow salted scrypt hashing, device binding, and account lockout protection.
    Returns signed PyJWT HS256 bearer session token.
    """
    client_ip = get_client_ip(request)
    service = AuthService(db)
    return await service.verify_auth(req, ip=client_ip)


@router.post(
    "/api/v1/auth/register",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new isolated store account with Mobile Number + 4-Digit PIN",
)
async def register_store_account(
    req: StoreRegisterRequest,
    request: Request,
    db: Any = Depends(get_db),
) -> AuthSessionResponse:
    """
    Public endpoint creating a brand-new isolated store account keyed by owner_phone
    with a salted scrypt PIN hash and store_id-scoped JWT bearer session token.
    """
    client_ip = get_client_ip(request)
    service = AuthService(db)
    return await service.register_store(req, ip=client_ip)


@router.post(
    "/api/v1/auth/logout",
    summary="E5: Logout and revoke active session tokens",
)
async def logout(
    store_id: str = Depends(get_current_store_id),
    db: Any = Depends(get_db),
):
    """
    E5: POST /api/v1/auth/logout
    Protected endpoint (bearer token). Bumps store token_version so existing tokens
    issued for this store are invalidated immediately.
    """
    service = AuthService(db)
    await service.logout(store_id)
    return {"success": True, "message": "Successfully logged out and revoked active tokens"}


@router.post(
    "/api/v1/store/setup",
    response_model=StoreProfile,
    summary="E3: Configure or update Store Setup Profile and Compliance",
)
async def setup_store(
    req: StoreSetupRequest,
    store_id: str = Depends(get_current_store_id),
    db: Any = Depends(get_db),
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
    db: Any = Depends(get_db),
) -> StoreProfile:
    """
    E4: GET /api/v1/store/profile
    Protected endpoint (bearer token). Returns current store profile strictly for caller store.
    """
    service = AuthService(db)
    return await service.get_store_profile(store_id)
