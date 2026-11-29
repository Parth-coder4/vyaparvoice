from typing import Any, Dict, Optional
from pydantic import BaseModel, Field
from fastapi import Request, status
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException


class ErrorDetail(BaseModel):
    code: str
    message: str
    degraded_mode: bool = False


class ErrorEnvelope(BaseModel):
    error: ErrorDetail


class VyaparAppException(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        degraded_mode: bool = False,
    ):
        self.code = code
        self.message = message
        self.status_code = status_code
        self.degraded_mode = degraded_mode
        super().__init__(message)


def build_error_response(
    code: str,
    message: str,
    status_code: int = status.HTTP_400_BAD_REQUEST,
    degraded_mode: bool = False,
) -> JSONResponse:
    envelope = ErrorEnvelope(
        error=ErrorDetail(code=code, message=message, degraded_mode=degraded_mode)
    )
    return JSONResponse(status_code=status_code, content=envelope.model_dump())


async def vyapar_exception_handler(request: Request, exc: VyaparAppException) -> JSONResponse:
    return build_error_response(
        code=exc.code,
        message=exc.message,
        status_code=exc.status_code,
        degraded_mode=exc.degraded_mode,
    )


async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    code = "HTTP_ERROR"
    if exc.status_code == status.HTTP_404_NOT_FOUND:
        code = "NOT_FOUND"
    elif exc.status_code == status.HTTP_401_UNAUTHORIZED:
        code = "UNAUTHORIZED"
    elif exc.status_code == status.HTTP_403_FORBIDDEN:
        code = "FORBIDDEN"
    elif exc.status_code == status.HTTP_405_METHOD_NOT_ALLOWED:
        code = "METHOD_NOT_ALLOWED"
    elif exc.status_code >= 500:
        code = "INTERNAL_SERVER_ERROR"

    message = str(exc.detail) if exc.detail else "An HTTP error occurred"
    return build_error_response(code=code, message=message, status_code=exc.status_code)


async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    first_err = errors[0] if errors else {}
    msg = first_err.get("msg", "Invalid request body or parameters")
    loc = " -> ".join([str(x) for x in first_err.get("loc", [])])
    if loc:
        msg = f"{loc}: {msg}"
    return build_error_response(
        code="VALIDATION_ERROR",
        message=msg,
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
    )


async def generic_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    return build_error_response(
        code="INTERNAL_SERVER_ERROR",
        message=str(exc) if str(exc) else "An unexpected error occurred",
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
