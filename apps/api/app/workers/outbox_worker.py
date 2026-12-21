import asyncio
import json
import logging
import random
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection
from apps.api.app.services.catalog_service import _resolve_tenant_id, _tenant_where_clause, DEFAULT_SHOP_ID

logger = logging.getLogger("outbox_worker")


def _is_postgres_conn(conn: Any) -> bool:
    return bool(getattr(conn, "is_postgres", False) or getattr(conn, "dialect", "") == "postgres")


async def _table_exists(conn: Any, table_name: str) -> bool:
    if _is_postgres_conn(conn):
        cur = await conn.execute(
            "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ? LIMIT 1",
            (table_name,),
        )
    else:
        cur = await conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?;",
            (table_name,),
        )
    return (await cur.fetchone()) is not None


class OutboxWorker:
    def __init__(
        self,
        poll_interval_sec: float = 2.0,
        idle_interval_sec: float = 15.0,
        batch_size: int = 50,
        request_timeout_sec: float = 10.0,
    ):
        self.poll_interval_sec = poll_interval_sec
        self.idle_interval_sec = idle_interval_sec
        self.batch_size = batch_size
        self.request_timeout_sec = request_timeout_sec
        self.is_running = False
        self._task: Optional[asyncio.Task] = None
        self.last_run_at: Optional[str] = None
        self._client: Optional[httpx.AsyncClient] = None
        self._transport: Optional[httpx.AsyncBaseTransport] = None

    def set_transport(self, transport: Optional[httpx.AsyncBaseTransport]) -> None:
        """Override the httpx transport (used in tests with httpx.MockTransport)."""
        self._transport = transport
        if self._client is not None:
            # Force recreation on next use so the new transport is picked up
            old_client = self._client
            self._client = None
            try:
                loop = asyncio.get_running_loop()
                loop.create_task(old_client.aclose())
            except RuntimeError:
                pass

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=httpx.Timeout(self.request_timeout_sec),
                transport=self._transport,
            )
        return self._client

    async def close_client(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
        self._client = None

    async def start(self) -> None:
        if self.is_running:
            return
        self.is_running = True
        self._task = asyncio.create_task(self._run_loop())
        logger.info("OutboxWorker started.")

    async def stop(self) -> None:
        if not self.is_running:
            await self.close_client()
            return
        self.is_running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        await self.close_client()
        logger.info("OutboxWorker stopped.")

    async def _run_loop(self) -> None:
        while self.is_running:
            processed = 0
            try:
                result = await self.process_pending_outbox()
                processed = result.get("processed", 0)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Error in outbox processing cycle: %s", str(e), exc_info=True)

            sleep_sec = (
                self.poll_interval_sec
                if processed > 0
                else max(self.poll_interval_sec, self.idle_interval_sec)
            )
            try:
                await asyncio.sleep(sleep_sec)
            except asyncio.CancelledError:
                break

    @staticmethod
    def _compute_backoff_iso(now_dt: datetime, attempts: int) -> str:
        base_delay = min(300.0, float(2 ** attempts))
        jitter = random.uniform(0.0, 0.25 * base_delay)
        return (now_dt + timedelta(seconds=base_delay + jitter)).isoformat()

    async def _build_event_payload(
        self,
        conn: Any,
        event_id: str,
        shop_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        if shop_id:
            tenant_sql, tenant_params = _tenant_where_clause(shop_id)
            evt_cur = await conn.execute(
                f"""
                SELECT seq_id, event_id, event_type, shop_id, store_id, payload_json,
                       prev_hash, event_hash, hash_version, created_at
                FROM ledger_events
                WHERE event_id = ? AND {tenant_sql}
                LIMIT 1
                """,
                [event_id, *tenant_params],
            )
        else:
            evt_cur = await conn.execute(
                """
                SELECT seq_id, event_id, event_type, shop_id, store_id, payload_json,
                       prev_hash, event_hash, hash_version, created_at
                FROM ledger_events
                WHERE event_id = ?
                LIMIT 1
                """,
                (event_id,),
            )
        evt = await evt_cur.fetchone()
        if not evt:
            return None

        evt_shop_id = evt["shop_id"] if "shop_id" in evt.keys() else evt["store_id"]
        created_at_val = (
            evt["created_at"].isoformat() if hasattr(evt["created_at"], "isoformat") else evt["created_at"]
        )

        try:
            parsed_payload = json.loads(evt["payload_json"]) if evt["payload_json"] else {}
        except Exception:
            parsed_payload = {"raw": evt["payload_json"]}

        payload: Dict[str, Any] = {
            "event_id": evt["event_id"],
            "event_type": evt["event_type"],
            "shop_id": evt_shop_id,
            "store_id": evt["store_id"],
            "seq_id": evt["seq_id"],
            "payload": parsed_payload,
            "prev_hash": evt["prev_hash"],
            "event_hash": evt["event_hash"],
            "hash_version": evt["hash_version"],
            "created_at": created_at_val,
        }

        if evt["event_type"] == "CHECKOUT":
            rec_cur = await conn.execute(
                """
                SELECT id, client_receipt_id, mode, customer_id, payment_mode, track,
                       subtotal_paise, gst_paise, total_paise, prev_due_paise, new_due_paise,
                       created_at
                FROM receipts
                WHERE ledger_event_id = ? AND store_id = ? AND shop_id = ?
                LIMIT 1
                """,
                (event_id, evt["store_id"], evt_shop_id),
            )
            rec = await rec_cur.fetchone()
            if rec:
                rec_dict = dict(rec)
                if hasattr(rec_dict.get("created_at"), "isoformat"):
                    rec_dict["created_at"] = rec_dict["created_at"].isoformat()
                payload["receipt"] = rec_dict

        return payload

    async def process_pending_outbox(self, shop_id: Optional[str] = None) -> Dict[str, Any]:
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.isoformat()
        self.last_run_at = now_iso

        target_url = settings.SYNC_TARGET_URL
        if not target_url:
            return {"processed": 0, "synced": 0, "failed": 0, "sync_enabled": False}

        max_attempts = settings.OUTBOX_MAX_ATTEMPTS
        timeout_sec = settings.OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS
        stale_cutoff_iso = (now_dt - timedelta(seconds=timeout_sec)).isoformat()

        conn = await get_db_connection()
        try:
            if not await _table_exists(conn, "sync_outbox"):
                return {"processed": 0, "synced": 0, "failed": 0, "sync_enabled": True}

            is_pg = _is_postgres_conn(conn)
            # 1. Recover stale in_flight claims and atomically claim due pending rows
            if not is_pg:
                await conn.execute("BEGIN IMMEDIATE")
            try:
                stale_sql = """
                    UPDATE sync_outbox
                    SET status = 'pending',
                        claimed_at = NULL,
                        updated_at = ?
                    WHERE status = 'in_flight'
                      AND claimed_at IS NOT NULL
                      AND claimed_at <= ?
                """
                stale_params: List[Any] = [now_iso, stale_cutoff_iso]
                if shop_id:
                    stale_sql += " AND shop_id = ?"
                    stale_params.append(shop_id)
                await conn.execute(stale_sql, stale_params)

                claim_sql = """
                    SELECT id, event_id, shop_id, attempts
                    FROM sync_outbox
                    WHERE status = 'pending'
                      AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
                """
                claim_params: List[Any] = [now_iso]
                if shop_id:
                    claim_sql += " AND shop_id = ?"
                    claim_params.append(shop_id)
                claim_sql += " ORDER BY COALESCE(created_at, updated_at) ASC, id ASC LIMIT ?"
                claim_params.append(self.batch_size)
                if is_pg:
                    claim_sql += " FOR UPDATE SKIP LOCKED"

                claim_cur = await conn.execute(claim_sql, claim_params)
                claimed_rows = await claim_cur.fetchall()
                if not claimed_rows:
                    await conn.commit()
                    return {"processed": 0, "synced": 0, "failed": 0, "sync_enabled": True}

                claimed_ids = [row["id"] for row in claimed_rows]
                placeholders = ",".join("?" for _ in claimed_ids)
                await conn.execute(
                    f"""
                    UPDATE sync_outbox
                    SET status = 'in_flight',
                        claimed_at = ?,
                        updated_at = ?
                    WHERE id IN ({placeholders})
                    """,
                    [now_iso, now_iso, *claimed_ids],
                )
                await conn.commit()
            except Exception:
                await conn.rollback()
                raise

            # 2. Deliver claimed rows over HTTP using persistent AsyncClient
            client = self._get_client()
            synced_count = 0
            failed_count = 0

            for row in claimed_rows:
                item_id = row["id"]
                event_id = row["event_id"]
                row_shop_id = row["shop_id"] if "shop_id" in row.keys() else shop_id
                new_attempts = int(row["attempts"] or 0) + 1
                finish_dt = datetime.now(timezone.utc)
                finish_iso = finish_dt.isoformat()

                try:
                    payload = (
                        await self._build_event_payload(conn, event_id, shop_id=shop_id)
                        if event_id
                        else None
                    )
                    if payload is None:
                        raise ValueError(f"Ledger event '{event_id}' not found for outbox item {item_id}")

                    headers: Dict[str, str] = {
                        "Content-Type": "application/json",
                        "Idempotency-Key": str(event_id),
                    }
                    if row_shop_id:
                        headers["X-Shop-Id"] = str(row_shop_id)
                    if settings.SYNC_AUTH_TOKEN:
                        headers["Authorization"] = f"Bearer {settings.SYNC_AUTH_TOKEN}"

                    resp = await client.post(target_url, json=payload, headers=headers)
                    if 200 <= resp.status_code < 300:
                        await conn.execute(
                            """
                            UPDATE sync_outbox
                            SET status = 'synced',
                                attempts = ?,
                                claimed_at = NULL,
                                next_attempt_at = NULL,
                                last_error = NULL,
                                updated_at = ?
                            WHERE id = ?
                            """,
                            (new_attempts, finish_iso, item_id),
                        )
                        await conn.commit()
                        synced_count += 1
                        continue

                    error_msg = f"HTTP {resp.status_code}: {resp.text[:300]}"
                except Exception as exc:
                    error_msg = str(exc)[:300] or exc.__class__.__name__

                is_exhausted = new_attempts >= max_attempts
                new_status = "failed" if is_exhausted else "pending"
                next_attempt_at = None if is_exhausted else self._compute_backoff_iso(finish_dt, new_attempts)

                await conn.execute(
                    """
                    UPDATE sync_outbox
                    SET status = ?,
                        attempts = ?,
                        claimed_at = NULL,
                        next_attempt_at = ?,
                        last_error = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (new_status, new_attempts, next_attempt_at, error_msg, finish_iso, item_id),
                )
                await conn.commit()
                if is_exhausted:
                    failed_count += 1

            return {
                "processed": len(claimed_rows),
                "synced": synced_count,
                "failed": failed_count,
                "sync_enabled": True,
            }
        finally:
            await conn.close()

    async def get_status_counts(
        self,
        store_id: Optional[str] = None,
        shop_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        sync_enabled = bool(settings.SYNC_TARGET_URL)
        conn = await get_db_connection()
        try:
            if not await _table_exists(conn, "sync_outbox"):
                return {
                    "pending_count": 0,
                    "in_flight_count": 0,
                    "synced_count": 0,
                    "failed_count": 0,
                    "sync_enabled": sync_enabled,
                    "last_run_at": self.last_run_at,
                }

            tenant_id = shop_id or store_id
            if tenant_id:
                tenant_sql, tenant_params = _tenant_where_clause(tenant_id, alias="le")
                cursor = await conn.execute(
                    f"""
                    SELECT
                        SUM(CASE WHEN so.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                        SUM(CASE WHEN so.status = 'in_flight' THEN 1 ELSE 0 END) AS in_flight_count,
                        SUM(CASE WHEN so.status = 'synced' THEN 1 ELSE 0 END) AS synced_count,
                        SUM(CASE WHEN so.status = 'failed' THEN 1 ELSE 0 END) AS failed_count
                    FROM sync_outbox so
                    INNER JOIN ledger_events le ON le.event_id = so.event_id
                    WHERE {tenant_sql}
                    """,
                    tenant_params,
                )
            else:
                cursor = await conn.execute(
                    """
                    SELECT
                        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                        SUM(CASE WHEN status = 'in_flight' THEN 1 ELSE 0 END) AS in_flight_count,
                        SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) AS synced_count,
                        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
                    FROM sync_outbox
                    """
                )
            row = await cursor.fetchone()
            return {
                "pending_count": (row["pending_count"] or 0) if row else 0,
                "in_flight_count": (row["in_flight_count"] or 0) if row else 0,
                "synced_count": (row["synced_count"] or 0) if row else 0,
                "failed_count": (row["failed_count"] or 0) if row else 0,
                "sync_enabled": sync_enabled,
                "last_run_at": self.last_run_at,
            }
        finally:
            await conn.close()


# Global outbox worker instance
outbox_worker = OutboxWorker()
