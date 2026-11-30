"""
VyaparVoice v2.0 - Core Security & Authentication Dependencies.
Fix 14: Require login on every route and scope every query by store.
"""

import inspect
import logging
from typing import Any, Dict, Optional
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection

logger = logging.getLogger("vyaparvoice_api.security")

security_scheme = HTTPBearer(auto_error=False)


async def get_current_store_id(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_scheme),
) -> str:
    """
    FastAPI dependency that enforces authentication across all protected routes.
    Extracts Bearer token, validates signature/expiration, and verifies store existence in DB.
    Raises HTTPException(401) on missing, invalid, expired, or non-existent store tokens.
    """
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    raw_token = credentials.credentials.strip()
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload: Optional[Dict[str, Any]] = None

    # 1. Attempt verification via auth_service.verify_token if provided
    try:
        from apps.api.app.services import auth_service
        if hasattr(auth_service, "verify_token"):
            verify_fn = getattr(auth_service, "verify_token")
            if inspect.iscoroutinefunction(verify_fn):
                payload = await verify_fn(raw_token)
            else:
                payload = verify_fn(raw_token)
    except Exception as exc:
        logger.warning("auth_service.verify_token failed: %s", str(exc))
        detail = getattr(exc, "message", getattr(exc, "detail", "Invalid token"))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(detail) if str(detail) else "Invalid token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # 2. Fallback validation if verify_token was not present or returned None
    if payload is None:
        secret_key = settings.SECRET_KEY or "vyaparvoice-pos-jaipur-secret-2026"
        # Try PyJWT HS256 decode requiring exp
        try:
            payload = jwt.decode(
                raw_token,
                secret_key,
                algorithms=["HS256"],
                options={"require": ["exp"]},
            )
        except Exception:
            # Try legacy verify_session_token if available
            try:
                from apps.api.app.services.auth_service import verify_session_token
                payload = verify_session_token(raw_token)
            except Exception:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid token",
                    headers={"WWW-Authenticate": "Bearer"},
                )

    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    store_id = payload.get("store_id") or payload.get("sub")
    if not store_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # 3. Verify store existence and token_version (if present) in database
    conn = await get_db_connection()
    try:
        table_info_cursor = await conn.execute("PRAGMA table_info(stores);")
        columns = [row["name"] for row in await table_info_cursor.fetchall()]

        cursor = await conn.execute(
            "SELECT * FROM stores WHERE id = ?",
            (store_id,),
        )
        store_row = await cursor.fetchone()
        if not store_row:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if "token_version" in columns and "token_version" in payload:
            expected_ver = store_row["token_version"]
            if expected_ver is not None and payload.get("token_version") != expected_ver:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Token has been revoked",
                    headers={"WWW-Authenticate": "Bearer"},
                )
    finally:
        await conn.close()

    try:
        request.state.store_id = store_id
        request.state.auth_payload = payload
    except Exception:
        pass

    return str(store_id)
