# VyaparVoice API Backend

VyaparVoice v2.0 is an offline-first, voice-native Retail ERP tailored for Bharat merchants across Kirana, Medical, and Electrical retail verticals.

## Architecture Highlights
- **FastAPI (Python 3.11+, Pydantic v2)** with async handlers.
- **SQLite WAL Concurrency**: WAL mode (`PRAGMA journal_mode=WAL;`), foreign keys enabled (`PRAGMA foreign_keys=ON;`), and 30.0s connection timeout.
- **Strict Error Envelope**: All API error responses strictly conform to `{"error": {"code": "...", "message": "...", "degraded_mode": boolean}}`.
- **Integer Currency Math**: All calculations execute in integer paise (never float) to prevent precision errors.
- **Background Sync Outbox Worker**: Asynchronous queue processor polling `sync_outbox` and surfacing counts via E16 (`GET /api/v1/sync/outbox/status`).
- **Structured JSON Logging**: Standardized JSON format across all request logs and system events.

## Endpoints Owned (SCAF-1)
- `GET /api/v1/sync/outbox/status` (E16): Returns status counts for `pending_count`, `synced_count`, `failed_count`, and `last_run_at`.

## Getting Started

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

2. Run tests:
   ```bash
   pytest apps/api/tests/test_db_wal.py
   ```

3. Run API server locally:
   ```bash
   uvicorn apps.api.app.main:app --reload --port 8000
   ```
