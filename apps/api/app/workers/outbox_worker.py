import asyncio
import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any
from apps.api.app.core.database import get_db_connection

logger = logging.getLogger("outbox_worker")


class OutboxWorker:
    def __init__(self, poll_interval_sec: float = 2.0, max_attempts: int = 3):
        self.poll_interval_sec = poll_interval_sec
        self.max_attempts = max_attempts
        self.is_running = False
        self._task: Optional[asyncio.Task] = None
        self.last_run_at: Optional[str] = None

    async def start(self):
        if self.is_running:
            return
        self.is_running = True
        self._task = asyncio.create_task(self._run_loop())
        logger.info("OutboxWorker started.")

    async def stop(self):
        if not self.is_running:
            return
        self.is_running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        logger.info("OutboxWorker stopped.")

    async def _run_loop(self):
        while self.is_running:
            try:
                await self.process_pending_outbox()
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Error in outbox processing cycle: %s", str(e), exc_info=True)
            
            try:
                await asyncio.sleep(self.poll_interval_sec)
            except asyncio.CancelledError:
                break

    async def process_pending_outbox(self) -> Dict[str, int]:
        now_iso = datetime.now(timezone.utc).isoformat()
        self.last_run_at = now_iso
        conn = await get_db_connection()
        try:
            # Check if sync_outbox exists
            cursor = await conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='sync_outbox';"
            )
            table_exists = await cursor.fetchone()
            if not table_exists:
                return {"processed": 0}

            # Fetch pending records
            cursor = await conn.execute(
                """
                SELECT id, event_id, attempts
                FROM sync_outbox
                WHERE status = 'pending'
                ORDER BY id ASC
                LIMIT 50;
                """
            )
            rows = await cursor.fetchall()
            if not rows:
                return {"processed": 0}

            for row in rows:
                item_id = row["id"]
                attempts = row["attempts"] + 1

                # In offline/local mode, outbox items are synced immediately or handled
                # Here we mark them synced or failed after max_attempts
                try:
                    # Simulated sync success
                    await conn.execute(
                        """
                        UPDATE sync_outbox
                        SET status = 'synced',
                            attempts = ?,
                            updated_at = ?
                        WHERE id = ?;
                        """,
                        (attempts, now_iso, item_id),
                    )
                except Exception as err:
                    new_status = "failed" if attempts >= self.max_attempts else "pending"
                    await conn.execute(
                        """
                        UPDATE sync_outbox
                        SET status = ?,
                            attempts = ?,
                            last_error = ?,
                            updated_at = ?
                        WHERE id = ?;
                        """,
                        (new_status, attempts, str(err), item_id),
                    )

            await conn.commit()
            return {"processed": len(rows)}
        finally:
            await conn.close()

    async def get_status_counts(self) -> Dict[str, Any]:
        conn = await get_db_connection()
        try:
            cursor = await conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='sync_outbox';"
            )
            table_exists = await cursor.fetchone()
            if not table_exists:
                return {
                    "pending_count": 0,
                    "synced_count": 0,
                    "failed_count": 0,
                    "last_run_at": self.last_run_at,
                }

            cursor = await conn.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                    SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) AS synced_count,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
                FROM sync_outbox;
                """
            )
            row = await cursor.fetchone()
            return {
                "pending_count": row["pending_count"] or 0,
                "synced_count": row["synced_count"] or 0,
                "failed_count": row["failed_count"] or 0,
                "last_run_at": self.last_run_at,
            }
        finally:
            await conn.close()


# Global outbox worker instance
outbox_worker = OutboxWorker()
