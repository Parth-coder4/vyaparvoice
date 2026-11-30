import json
import logging
import os
import sys
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection, init_db_schema
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.core.errors import (
    VyaparAppException,
    vyapar_exception_handler,
    http_exception_handler,
    validation_exception_handler,
    generic_exception_handler,
)
from apps.api.app.routers.sync import router as sync_router
from apps.api.app.routers.catalog import router as catalog_router
from apps.api.app.routers.auth import router as auth_router
from apps.api.app.routers.voice import router as voice_router
from apps.api.app.routers.checkout import router as checkout_router
from apps.api.app.routers.stock import router as stock_router
from apps.api.app.routers.radar import router as radar_router
from apps.api.app.routers.khata_ledger import router as khata_ledger_router
from apps.api.app.mocks.voice_ocr_stubs import router as mock_router
from apps.api.app.workers.outbox_worker import outbox_worker


class JsonFormatter(logging.Formatter):
    """Structured JSON log formatter."""
    def format(self, record: logging.LogRecord) -> str:
        log_obj = {
            "timestamp": self.formatTime(record, self.datefmt),
            "level": record.levelname,
            "name": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            log_obj["exception"] = self.formatException(record.exc_info)
        return json.dumps(log_obj)


def configure_logging():
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root_logger = logging.getLogger()
    root_logger.setLevel(logging.INFO)
    # Remove existing handlers to avoid duplicates
    for h in list(root_logger.handlers):
        root_logger.removeHandler(h)
    root_logger.addHandler(handler)


configure_logging()
logger = logging.getLogger("vyaparvoice_api")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    # Lifespan startup: initialize DB schema, execute idempotent seed, and start outbox worker
    logger.info("Initializing SQLite database connection and schemas...")
    conn = await get_db_connection()
    try:
        await init_db_schema(conn)
    finally:
        await conn.close()

    logger.info("Running Nov 2026 synthetic seed (idempotent)...")
    seed_database(settings.SQLITE_DB_PATH)

    logger.info("Starting outbox background worker...")
    await outbox_worker.start()

    yield

    # Lifespan shutdown: stop worker
    logger.info("Shutting down outbox worker...")
    await outbox_worker.stop()


app = FastAPI(
    title="VyaparVoice API",
    description="Offline-First Voice-Native Retail ERP for Bharat",
    version="2.0.0",
    lifespan=lifespan,
)

# CORS Middleware
origins = settings.CORS_ORIGINS if settings.CORS_ORIGINS else ["*"]
allow_credentials = False if origins == ["*"] or (len(origins) == 1 and origins[0] == "*") else True
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    start_time = time.time()
    response = await call_next(request)
    duration_ms = round((time.time() - start_time) * 1000, 2)
    log_data = {
        "method": request.method,
        "path": request.url.path,
        "status_code": response.status_code,
        "duration_ms": duration_ms,
    }
    logger.info(json.dumps(log_data))
    return response


# Register strict ErrorEnvelope handlers
app.add_exception_handler(VyaparAppException, vyapar_exception_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, generic_exception_handler)

# Include All Real Routers (E1-E16)
app.include_router(sync_router)
app.include_router(catalog_router)
app.include_router(auth_router)
app.include_router(voice_router)
app.include_router(checkout_router)
app.include_router(stock_router)
app.include_router(radar_router)
app.include_router(khata_ledger_router)

# Mock stubs gated behind explicit USE_MOCK_STUBS=true flag (default false)
if settings.USE_MOCK_STUBS or os.getenv("USE_MOCK_STUBS", "false").lower() in ("true", "1"):
    logger.info("Mounting mock stubs router (USE_MOCK_STUBS=true)")
    app.include_router(mock_router)


def _is_vision_library_available() -> bool:
    try:
        from google import genai  # noqa: F401
        return True
    except ImportError:
        pass
    try:
        import google.generativeai  # noqa: F401
        return True
    except ImportError:
        pass
    return False


@app.get("/health")
async def health_check():
    asr_available = bool(settings.GROQ_API_KEY)
    vision_available = bool(settings.GEMINI_API_KEY and _is_vision_library_available())
    tts_available = bool(settings.SARVAM_API_KEY)
    degraded = not (asr_available and vision_available and tts_available)

    health_data = {
        "status": "healthy",
        "asr_available": asr_available,
        "vision_available": vision_available,
        "tts_available": tts_available,
        "degraded_mode": degraded,
    }
    if (settings.ENVIRONMENT or "").strip().lower() == "development":
        health_data["demo_reference_date"] = settings.DEMO_REFERENCE_DATE
    return health_data


@app.get("/health/ready")
async def health_ready():
    try:
        conn = await get_db_connection()
        try:
            # 1. Check database connectivity
            cursor = await conn.execute("SELECT 1;")
            await cursor.fetchone()

            # 2. Check schema readiness: ensure core tables exist
            cursor = await conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('stores', 'skus', 'receipts', 'sync_outbox');"
            )
            rows = await cursor.fetchall()
            existing_tables = {row[0] for row in rows}
            required_tables = {"stores", "skus", "receipts", "sync_outbox"}
            if not required_tables.issubset(existing_tables):
                raise RuntimeError(f"Missing core schema tables: {required_tables - existing_tables}")
        finally:
            await conn.close()

        return {
            "status": "ok",
            "database": "connected",
            "schema_ready": True,
            "schema_version": "v2.0",
        }
    except Exception as exc:
        logger.error("Health ready check failed: %s", exc)
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "unavailable",
                "database": "disconnected",
                "detail": str(exc),
            },
        )
