import os
from typing import List, Optional
from pydantic_settings import BaseSettings
from pydantic import Field


class Settings(BaseSettings):
    DEMO_REFERENCE_DATE: str = Field(default="2026-11-23", description="Anchor date for demo expiry & radar calculations")
    SQLITE_DB_PATH: str = Field(default="vyaparvoice.db", description="Path to SQLite database file")
    
    # Optional external AI API keys
    GROQ_API_KEY: Optional[str] = Field(default=None, description="Groq Whisper cloud ASR key")
    GEMINI_API_KEY: Optional[str] = Field(default=None, description="Google Gemini API key")
    SARVAM_API_KEY: Optional[str] = Field(default=None, description="Sarvam AI speech key")
    
    # Mock stubs gate (default false)
    USE_MOCK_STUBS: bool = Field(default=False, description="Explicit flag to mount mock stubs router")
    
    HOST: str = Field(default="0.0.0.0")
    PORT: int = Field(default=8000)
    ENVIRONMENT: str = Field(default="development")
    CORS_ORIGINS: List[str] = Field(default=["*"])

    model_config = {
        "env_file": ".env",
        "env_file_encoding": "utf-8",
        "extra": "ignore",
    }


settings = Settings()
