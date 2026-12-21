import logging
import os
import secrets
from pathlib import Path
from typing import Any, List, Optional
from pydantic_settings import BaseSettings
from pydantic import Field, field_validator, model_validator

logger = logging.getLogger("vyaparvoice_api.config")

KNOWN_INSECURE_SECRETS = {
    "change-this-in-production",
    "default_secret",
    "secret",
    "secret_key",
    "vyaparvoice-pos-jaipur-secret-2026",
    "supersecret",
    "admin",
}


class Settings(BaseSettings):
    DEMO_REFERENCE_DATE: str = Field(default="2026-11-23", description="Anchor date for demo expiry & radar calculations")
    IS_DEMO: bool = Field(default=True, description="Explicit demo setting flag. When True, DEMO_REFERENCE_DATE may be used as reference date.")
    DEMO_AUTH: bool = Field(default=False, description="Explicit flag to allow demo OTP / PIN authentication bypass in development")
    SQLITE_DB_PATH: str = Field(default="vyaparvoice.db", description="Path to SQLite database file")
    
    # Secret key for JWT and session signing
    SECRET_KEY: Optional[str] = Field(default=None, description="Secret key for JWT and session signing")

    # Multi-tenant PostgreSQL / Supabase settings (empty DATABASE_URL uses SQLite fallback)
    DATABASE_URL: str = Field(default="", description="PostgreSQL / Supabase connection URL")
    SUPABASE_URL: str = Field(default="", description="Supabase project URL (e.g. https://<ref>.supabase.co)")
    SUPABASE_JWT_SECRET: str = Field(default="", description="Supabase HS256 JWT secret")
    SUPABASE_ANON_KEY: str = Field(default="", description="Supabase anonymous/publishable key")

    # Optional external AI API keys
    GROQ_API_KEY: Optional[str] = Field(default=None, description="Groq Whisper cloud ASR key")
    GEMINI_API_KEY: Optional[str] = Field(default=None, description="Google Gemini API key")
    SARVAM_API_KEY: Optional[str] = Field(default=None, description="Sarvam AI speech key")

    # Outbox cloud sync settings
    SYNC_TARGET_URL: Optional[str] = Field(default=None, description="Upstream cloud sync endpoint URL")
    SYNC_AUTH_TOKEN: Optional[str] = Field(default=None, description="Bearer token for upstream cloud sync")
    OUTBOX_MAX_ATTEMPTS: int = Field(default=5, ge=1, description="Max outbox delivery attempts before marking failed")
    OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS: int = Field(default=300, ge=1, description="Seconds before stale in_flight outbox rows are recovered")
    
    # Mock stubs gate (default false)
    USE_MOCK_STUBS: bool = Field(default=False, description="Explicit flag to mount mock stubs router")
    
    HOST: str = Field(default="0.0.0.0")
    PORT: int = Field(default=8000)
    ENVIRONMENT: str = Field(default="development")
    CORS_ORIGINS: List[str] = Field(default=["*"])

    @field_validator(
        "GROQ_API_KEY",
        "GEMINI_API_KEY",
        "SARVAM_API_KEY",
        "SECRET_KEY",
        "SYNC_TARGET_URL",
        "SYNC_AUTH_TOKEN",
        mode="before",
    )
    @classmethod
    def empty_str_to_none(cls, v: Any) -> Optional[str]:
        if isinstance(v, str):
            stripped = v.strip()
            return stripped if stripped else None
        return v

    @model_validator(mode="after")
    def validate_secret_key(self) -> "Settings":
        env = (self.ENVIRONMENT or "").strip().lower()
        is_dev = env == "development"
        sec = self.SECRET_KEY

        if is_dev:
            if not sec:
                self.SECRET_KEY = "vyaparvoice-pos-jaipur-dev-secret-key-32bytes-min!!"
                logger.info(
                    "SECRET_KEY not configured in development environment. "
                    "Using stable development secret key so sessions persist across restarts."
                )
        else:
            if not sec:
                raise ValueError(
                    f"SECRET_KEY must be explicitly configured when ENVIRONMENT='{self.ENVIRONMENT}'. "
                    "It cannot be empty or None."
                )
            if sec.strip().lower() in KNOWN_INSECURE_SECRETS:
                raise ValueError(
                    f"SECRET_KEY is set to a known insecure default value ('{sec}'). "
                    "Provide a strong random secret of at least 32 bytes in non-development environments."
                )
            if len(sec.encode("utf-8")) < 32:
                raise ValueError(
                    f"SECRET_KEY must be at least 32 bytes long in '{self.ENVIRONMENT}' (got {len(sec.encode('utf-8'))} bytes)."
                )
        return self

    @property
    def is_postgres(self) -> bool:
        url = (self.DATABASE_URL or "").strip().lower()
        return url.startswith(("postgres://", "postgresql://"))

    @property
    def db_backend(self) -> str:
        return "postgres" if self.is_postgres else "sqlite"

    @property
    def supabase_auth_configured(self) -> bool:
        return bool((self.SUPABASE_URL or "").strip() or (self.SUPABASE_JWT_SECRET or "").strip())

    model_config = {
        "env_file": str(Path(__file__).resolve().parents[2] / ".env"),
        "env_file_encoding": "utf-8",
        "extra": "ignore",
    }


settings = Settings()
