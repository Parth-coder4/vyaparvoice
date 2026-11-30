import os
import tempfile
import asyncio
import sqlite3
import aiosqlite
from httpx import AsyncClient, ASGITransport

from apps.api.app.main import app
from apps.api.app.core.config import settings
from apps.api.app.core.database import (
    DEFAULT_CONNECT_TIMEOUT,
    get_db_connection,
    init_sqlite_sync_conn,
    init_db_schema,
)
from apps.api.app.workers.outbox_worker import outbox_worker
from apps.api.app.core.errors import VyaparAppException


def test_sqlite_wal_and_pragmas():
    """Verify SQLite WAL mode, foreign keys, and 30s timeout are enforced."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
        temp_db_path = tf.name

    async def _run():
        conn = await get_db_connection(temp_db_path)
        try:
            # Check journal_mode is WAL
            cursor = await conn.execute("PRAGMA journal_mode;")
            row = await cursor.fetchone()
            assert row[0].lower() == "wal"

            # Check foreign_keys is ON
            cursor = await conn.execute("PRAGMA foreign_keys;")
            row = await cursor.fetchone()
            assert row[0] == 1
        finally:
            await conn.close()

    try:
        asyncio.run(_run())

        # Test sync connection helper
        sync_conn = init_sqlite_sync_conn(temp_db_path)
        try:
            cursor = sync_conn.execute("PRAGMA journal_mode;")
            assert cursor.fetchone()[0].lower() == "wal"

            cursor = sync_conn.execute("PRAGMA foreign_keys;")
            assert cursor.fetchone()[0] == 1
        finally:
            sync_conn.close()

        # Verify timeout setting
        assert DEFAULT_CONNECT_TIMEOUT == 30.0

    finally:
        if os.path.exists(temp_db_path):
            os.remove(temp_db_path)


def test_error_envelope_formatting():
    """Verify strict ErrorEnvelope schema: {"error": {"code", "message", "degraded_mode"}}."""
    async def _run():
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Test 404 error
            res = await client.get("/api/v1/non_existent_route")
            assert res.status_code == 404
            data = res.json()
            assert "error" in data
            assert "code" in data["error"]
            assert "message" in data["error"]
            assert "degraded_mode" in data["error"]
            assert data["error"]["code"] == "NOT_FOUND"

            # Test 405 error
            res_post = await client.post("/api/v1/sync/outbox/status")
            assert res_post.status_code == 405
            post_data = res_post.json()
            assert "error" in post_data
            assert post_data["error"]["code"] == "METHOD_NOT_ALLOWED"

    asyncio.run(_run())


def test_e16_outbox_status_endpoint():
    """Verify E16 GET /api/v1/sync/outbox/status returns valid store-scoped OutboxStatusResponse."""
    import httpx
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
        temp_db_path = tf.name

    original_db = settings.SQLITE_DB_PATH
    original_url = settings.SYNC_TARGET_URL
    settings.SQLITE_DB_PATH = temp_db_path

    async def _run():
        # Initialize schema and seed a store, ledger_event, and sync_outbox row
        conn = await get_db_connection()
        await init_db_schema(conn)
        await conn.execute(
            """
            INSERT OR IGNORE INTO stores (id, shop_name, city, created_at)
            VALUES ('STORE-001', 'Test Store', 'Jaipur', '2026-11-23T10:00:00Z');
            """
        )
        await conn.execute(
            """
            INSERT INTO ledger_events (event_id, event_type, store_id, payload_json, prev_hash, event_hash, hash_version, created_at)
            VALUES ('evt_test_1', 'STOCK_IN_MANUAL', 'STORE-001', '{}', '0', 'abc', 2, '2026-11-23T10:00:00Z');
            """
        )
        await conn.execute(
            """
            INSERT INTO sync_outbox (event_id, status, attempts, created_at, updated_at)
            VALUES ('evt_test_1', 'pending', 0, '2026-11-23T10:00:00Z', '2026-11-23T10:00:00Z');
            """
        )
        await conn.commit()
        await conn.close()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Query status with sync disabled
            settings.SYNC_TARGET_URL = None
            res = await client.get("/api/v1/sync/outbox/status")
            assert res.status_code == 200
            data = res.json()
            assert data["pending_count"] == 1
            assert data["synced_count"] == 0
            assert data["failed_count"] == 0
            assert data["sync_enabled"] is False

            # Process with outbox worker when SYNC_TARGET_URL is configured
            settings.SYNC_TARGET_URL = "https://sync.example.com/events"
            outbox_worker.set_transport(
                httpx.MockTransport(lambda req: httpx.Response(200, json={"ok": True}))
            )
            result = await outbox_worker.process_pending_outbox()
            assert result["processed"] == 1

            # Query status again
            res_after = await client.get("/api/v1/sync/outbox/status")
            assert res_after.status_code == 200
            data_after = res_after.json()
            assert data_after["pending_count"] == 0
            assert data_after["synced_count"] == 1
            assert data_after["failed_count"] == 0
            assert data_after["sync_enabled"] is True
            assert data_after["last_run_at"] is not None

    try:
        asyncio.run(_run())
    finally:
        outbox_worker.set_transport(None)
        settings.SYNC_TARGET_URL = original_url
        settings.SQLITE_DB_PATH = original_db
        if os.path.exists(temp_db_path):
            os.remove(temp_db_path)


def test_health_check_endpoint():
    """Verify GET /health returns demo reference date and degraded mode flag."""
    async def _run():
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.get("/health")
            assert res.status_code == 200
            data = res.json()
            assert data["status"] == "healthy"
            assert data["demo_reference_date"] == "2026-11-23"
            assert "degraded_mode" in data

    asyncio.run(_run())

