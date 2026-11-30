import os
import re
from pathlib import Path
import pytest
from httpx import AsyncClient, ASGITransport
from apps.api.app.main import app
from apps.api.app.core.config import settings

REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent


def test_api_dockerfile_config():
    """Verify apps/api/Dockerfile meets all constraints."""
    dockerfile_path = REPO_ROOT / "apps" / "api" / "Dockerfile"
    assert dockerfile_path.exists(), f"Missing {dockerfile_path}"
    content = dockerfile_path.read_text(encoding="utf-8")

    # Base image: python:3.11-slim
    assert re.search(r"FROM\s+python:3\.11-slim", content, re.IGNORECASE), "Must use python:3.11-slim"

    # Non-root user setup and directive
    assert re.search(r"USER\s+\w+", content), "Must specify non-root USER"
    assert "useradd" in content or "adduser" in content, "Must create dedicated user"

    # Port 8000 exposed
    assert re.search(r"EXPOSE\s+8000", content), "Must EXPOSE 8000"

    # Data directory / volume mount readiness
    assert "/data" in content, "Must configure /data directory for SQLite WAL mount"

    # Healthcheck directive present
    assert "HEALTHCHECK" in content, "Must include HEALTHCHECK instruction"
    assert "/health" in content, "Healthcheck should query /health"


def test_web_dockerfile_config():
    """Verify apps/web/Dockerfile meets multi-stage and standalone constraints."""
    dockerfile_path = REPO_ROOT / "apps" / "web" / "Dockerfile"
    assert dockerfile_path.exists(), f"Missing {dockerfile_path}"
    content = dockerfile_path.read_text(encoding="utf-8")

    # Base image: node:20-alpine
    assert re.search(r"node:20-alpine", content, re.IGNORECASE), "Must use node:20-alpine"

    # Multi-stage check (deps, builder, runner)
    assert content.count("FROM") >= 2, "Must be a multi-stage Docker build"

    # Non-root user directive
    assert re.search(r"USER\s+nextjs|USER\s+\w+", content), "Must specify non-root USER"

    # Next.js standalone and API_INTERNAL_URL proxy
    assert "API_INTERNAL_URL" in content, "Must specify API_INTERNAL_URL"
    assert "http://api:8000/api/:path*" in content, "Must target http://api:8000/api/:path*"
    assert "standalone" in content, "Must reference standalone build output"

    # Port 3000 exposed
    assert re.search(r"EXPOSE\s+3000", content), "Must EXPOSE 3000"


def test_docker_compose_config():
    """Verify docker-compose.yml orchestrates api, web, networks, and WAL volume."""
    compose_path = REPO_ROOT / "docker-compose.yml"
    assert compose_path.exists(), f"Missing {compose_path}"
    content = compose_path.read_text(encoding="utf-8")

    # Services present
    assert "api:" in content, "Compose must define api service"
    assert "web:" in content, "Compose must define web service"

    # Named volume for SQLite data
    assert "vyapar_sqlite_data:/data" in content, "api service must mount vyapar_sqlite_data:/data"
    assert "vyapar_sqlite_data:" in content, "Must declare named volume vyapar_sqlite_data"

    # Internal bridge network
    assert "vyapar_internal_net" in content, "Must declare internal bridge network"
    assert "bridge" in content, "Network driver must be bridge"

    # Env file reference
    assert ".env.example" in content or ".env" in content, "Must reference env_file"

    # Depends on health condition
    assert "depends_on:" in content, "web service must specify depends_on"
    assert "condition: service_healthy" in content, "web must wait for api condition: service_healthy"


@pytest.mark.asyncio
async def test_api_health_endpoint():
    """Verify FastAPI /health endpoint returns healthy status and metadata."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "healthy"
        assert "demo_reference_date" in data
        assert data["demo_reference_date"] == "2026-11-23"
        assert "degraded_mode" in data


@pytest.mark.asyncio
async def test_api_health_detailed_flags():
    """Verify /health returns detailed availability flags."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "healthy"
        assert "asr_available" in data
        assert "vision_available" in data
        assert "tts_available" in data
        assert "degraded_mode" in data
        assert isinstance(data["asr_available"], bool)
        assert isinstance(data["vision_available"], bool)
        assert isinstance(data["tts_available"], bool)
        assert isinstance(data["degraded_mode"], bool)


@pytest.mark.asyncio
async def test_api_health_production_no_demo_leak(monkeypatch):
    """Verify /health hides demo_reference_date and secrets in production."""
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "healthy"
        assert "demo_reference_date" not in data
        assert "secret_key" not in data
        assert "SECRET_KEY" not in data


@pytest.mark.asyncio
async def test_api_health_ready_success():
    """Verify /health/ready returns 200 when database and schema are initialized."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health/ready")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "ok"
        assert data.get("database") == "connected"
        assert data.get("schema_ready") is True


@pytest.mark.asyncio
async def test_api_health_ready_failure(monkeypatch):
    """Verify /health/ready returns 503 if database check fails."""
    async def mock_fail_db():
        raise RuntimeError("Database connection refused")

    monkeypatch.setattr("apps.api.app.main.get_db_connection", mock_fail_db)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health/ready")
        assert response.status_code == 503
        data = response.json()
        assert data.get("status") == "unavailable"
        assert data.get("database") == "disconnected"


def test_settings_validation_and_ephemeral_secret():
    """Verify Settings behaves correctly for SECRET_KEY, DEMO_AUTH and empty API keys."""
    from apps.api.app.core.config import Settings

    # Dev generates random SECRET_KEY if not provided
    s_dev = Settings(ENVIRONMENT="development", SECRET_KEY=None)
    assert s_dev.SECRET_KEY is not None
    assert len(s_dev.SECRET_KEY) >= 32
    assert s_dev.DEMO_AUTH is False

    # Empty string API keys stripped to None
    s_keys = Settings(
        ENVIRONMENT="development",
        GROQ_API_KEY="   ",
        GEMINI_API_KEY="",
        SARVAM_API_KEY="\t",
    )
    assert s_keys.GROQ_API_KEY is None
    assert s_keys.GEMINI_API_KEY is None
    assert s_keys.SARVAM_API_KEY is None

    # Production rejects missing, default, or short secret
    with pytest.raises(ValueError, match="SECRET_KEY must be explicitly configured"):
        Settings(ENVIRONMENT="production", SECRET_KEY=None)

    with pytest.raises(ValueError, match="known insecure default value"):
        Settings(ENVIRONMENT="production", SECRET_KEY="change-this-in-production")

    with pytest.raises(ValueError, match="at least 32 bytes"):
        Settings(ENVIRONMENT="production", SECRET_KEY="short-secret-key")

    s_prod = Settings(ENVIRONMENT="production", SECRET_KEY="a" * 32)
    assert s_prod.SECRET_KEY == "a" * 32
