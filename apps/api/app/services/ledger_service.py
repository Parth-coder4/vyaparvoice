"""
VyaparVoice v2.0 - Append-Only Cryptographic Ledger and Checkout Transaction Service.
Contract Version: v1.0 (FEAT-1, R2, R3, NFR2, C1, C2, C4).

Capabilities:
1. Append-only SQLite atomic transaction:
   - Stock deduction from skus and sku_batches (FEFO).
   - Khata customer balance reconciliation:
     e.g. Raju Sharma: 24600 prev + 9400 today = 34000 paise due.
   - Insert receipt row.
   - Insert sync_outbox row for offline cloud synchronization.
   - Insert ledger_events row with SHA-256 hash chaining:
     SHA256(prev_hash + "|" + event_type + "|" + canonical_payload + "|" + created_at)
2. Cryptographic Hash Chain Audit & Tamper Detection:
   - verify_hash_chain() iterates every event in seq_id order, recalculates hashes,
     and immediately detects any altered payload, seq link, or hash tampering.
"""

import hashlib
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any, Union, Literal
import aiosqlite
from pydantic import BaseModel, Field

from apps.api.app.core.config import settings
from apps.api.app.mocks.voice_ocr_stubs import (
    StoreMode,
    PaymentMode,
)
from apps.api.app.services.unit_fefo_engine import calculate_gst_split

ReceiptTrack = Literal["gst_pakka", "estimate"]
LedgerEventType = Literal["CHECKOUT", "STOCK_IN_OCR", "STOCK_IN_MANUAL", "STOCK_IN_VOICE", "RETURN_MARKED"]


# --- PYDANTIC CONTRACT SCHEMAS ---

class CheckoutCommitRequest(BaseModel):
    mode: StoreMode
    payment_mode: PaymentMode
    track: ReceiptTrack = "gst_pakka"
    customer_id: Optional[str] = None
    customer_name: Optional[str] = None
    items: List[Dict[str, Any]] = Field(default_factory=list)


class CheckoutReceiptResponse(BaseModel):
    receipt_id: str
    store_name: str
    device_key: str
    mode: StoreMode
    track: ReceiptTrack
    payment_mode: PaymentMode
    customer_name: Optional[str] = None
    items: List[Dict[str, Any]] = Field(default_factory=list)
    subtotal_paise: int
    gst_paise: int
    total_paise: int
    prev_due_paise: int
    new_due_paise: int
    ledger_seq_id: int
    event_hash: str
    prev_hash: str
    created_at: str


class LedgerEventRecord(BaseModel):
    seq_id: int
    event_id: str
    event_type: str
    payload_summary: str
    prev_hash: str
    event_hash: str
    created_at: str


class LedgerVerifyResponse(BaseModel):
    chain_valid: bool
    checked_count: int
    broken_seq_id: Optional[int] = None
    events: List[LedgerEventRecord] = Field(default_factory=list)
    error: Optional[str] = None


class StockIntakeCommitRequest(BaseModel):
    source: Literal["ocr", "voice", "barcode", "manual"]
    mode: StoreMode
    invoice_no: Optional[str] = None
    distributor_name: Optional[str] = None
    items: List[Dict[str, Any]] = Field(default_factory=list)


class StockIntakeResponse(BaseModel):
    committed_count: int
    ledger_seq_id: int
    event_hash: str
    updated_sku_ids: List[str] = Field(default_factory=list)
    radar_refreshed: bool = True


# --- DETERMINISTIC HASHING HELPERS ---

def canonical_json(data: Any) -> str:
    """Produces deterministic, sort-keyed, whitespace-minified canonical JSON."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"))


def compute_ledger_hash(
    prev_hash: str,
    event_type: str,
    canonical_payload: str,
    created_at: str,
    event_id: Optional[str] = None,
) -> str:
    """
    Computes SHA-256 digest matching CONTRACTS v1.0:
    SHA256(prev_hash + "|" + event_type + "|" + canonical_payload + "|" + created_at)
    """
    raw = f"{prev_hash}|{event_type}|{canonical_payload}|{created_at}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class LedgerService:
    """
    Core deterministic financial and audit engine for VyaparVoice.
    Executes atomic SQLite WAL transactions with 100% SHA-256 hash chaining.
    """

    def __init__(self, db: Union[aiosqlite.Connection, sqlite3.Connection]):
        self.db = db

    # --- ASYNC METHODS (FastAPI Routes) ---

    async def commit_checkout(
        self,
        req: CheckoutCommitRequest,
        store_id: str = "STORE-001",
        created_at: Optional[str] = None,
    ) -> CheckoutReceiptResponse:
        """
        Executes atomic append-only checkout transaction:
        1. Stock deduction (skus & sku_batches).
        2. Khata balance update (e.g. Raju Sharma Udhaar).
        3. Receipt record creation.
        4. sync_outbox queued row.
        5. ledger_events append with SHA-256 hash chaining.
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async commit requires aiosqlite connection"

        ref_date = settings.DEMO_REFERENCE_DATE or "2026-11-23"
        now_ts = created_at or f"{ref_date}T{datetime.now(timezone.utc).strftime('%H:%M:%SZ')}"

        # 1. Fetch store info
        store_row = None
        cur = await self.db.execute("SELECT shop_name, device_key FROM stores WHERE id = ?", (store_id,))
        store_row = await cur.fetchone()
        store_name = store_row["shop_name"] if store_row else "Shree Ganesh Retail and Medical"
        device_key = store_row["device_key"] if store_row else "EDL-POS-JAIPUR-04"

        # 2. Financial calculation in deterministic integer paise
        subtotal_paise, gst_paise, total_paise = calculate_gst_split(req.items, track=req.track)

        # 3. Khata customer balance reconciliation
        customer_id = req.customer_id
        customer_name = req.customer_name
        prev_due_paise = 0
        new_due_paise = 0

        # Attempt to locate customer
        cust_row = None
        if customer_id:
            c_cur = await self.db.execute(
                "SELECT id, name, balance_paise FROM khata_customers WHERE id = ?", (customer_id,)
            )
            cust_row = await c_cur.fetchone()
        elif customer_name:
            c_cur = await self.db.execute(
                "SELECT id, name, balance_paise FROM khata_customers WHERE store_id = ? AND LOWER(name) LIKE ?",
                (store_id, f"%{customer_name.lower().strip()}%"),
            )
            cust_row = await c_cur.fetchone()

        if cust_row:
            customer_id = cust_row["id"]
            customer_name = cust_row["name"]
            prev_due_paise = int(cust_row["balance_paise"])
            if req.payment_mode == "udhaar":
                # E.g. Raju Sharma: 24600 + 9400 = 34000 paise
                new_due_paise = prev_due_paise + total_paise
                await self.db.execute(
                    "UPDATE khata_customers SET balance_paise = ?, last_tx_at = ? WHERE id = ?",
                    (new_due_paise, now_ts, customer_id),
                )
            else:
                new_due_paise = prev_due_paise
                await self.db.execute(
                    "UPDATE khata_customers SET last_tx_at = ? WHERE id = ?",
                    (now_ts, customer_id),
                )
        elif customer_name and req.payment_mode == "udhaar":
            # New Udhaar customer creation
            customer_id = f"CUST-{uuid.uuid4().hex[:8].upper()}"
            prev_due_paise = 0
            new_due_paise = total_paise
            await self.db.execute(
                """
                INSERT INTO khata_customers (id, store_id, name, balance_paise, last_tx_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (customer_id, store_id, customer_name, new_due_paise, now_ts),
            )

        # 4. Stock deductions from skus and sku_batches
        for item in req.items:
            sku_id = item.get("sku_id")
            if not sku_id:
                continue
            qty_base = float(item.get("qty_base", item.get("qty", 1.0)))
            batch_no = item.get("batch_no")

            # Deduct from master SKU stock
            await self.db.execute(
                "UPDATE skus SET stock_base_qty = MAX(0.0, stock_base_qty - ?) WHERE id = ?",
                (qty_base, sku_id),
            )

            # Deduct from specific batch if provided
            if batch_no:
                await self.db.execute(
                    "UPDATE sku_batches SET qty_base = MAX(0.0, qty_base - ?) WHERE sku_id = ? AND batch_no = ?",
                    (qty_base, sku_id, batch_no),
                )

        # 5. Fetch previous ledger event hash for cryptographic chaining
        last_evt_cur = await self.db.execute(
            "SELECT event_hash FROM ledger_events ORDER BY seq_id DESC LIMIT 1"
        )
        last_evt = await last_evt_cur.fetchone()
        prev_hash = last_evt["event_hash"] if last_evt else ("0" * 64)

        # 6. Generate canonical ledger event
        event_id = f"EVT-CHK-{uuid.uuid4().hex[:10].upper()}"
        receipt_id = f"REC-{uuid.uuid4().hex[:10].upper()}"

        payload_dict = {
            "receipt_id": receipt_id,
            "mode": req.mode,
            "payment_mode": req.payment_mode,
            "track": req.track,
            "customer_id": customer_id,
            "customer_name": customer_name,
            "item_count": len(req.items),
            "subtotal_paise": subtotal_paise,
            "gst_paise": gst_paise,
            "total_paise": total_paise,
            "prev_due_paise": prev_due_paise,
            "new_due_paise": new_due_paise,
        }
        canonical_payload = canonical_json(payload_dict)

        event_hash = compute_ledger_hash(
            prev_hash=prev_hash,
            event_type="CHECKOUT",
            canonical_payload=canonical_payload,
            created_at=now_ts,
            event_id=event_id,
        )

        # 7. Insert ledger event
        evt_insert = await self.db.execute(
            """
            INSERT INTO ledger_events (
                event_id, event_type, store_id, payload_json, prev_hash, event_hash, created_at
            ) VALUES (?, 'CHECKOUT', ?, ?, ?, ?, ?)
            """,
            (event_id, store_id, canonical_payload, prev_hash, event_hash, now_ts),
        )
        ledger_seq_id = evt_insert.lastrowid

        # 8. Insert receipt record
        items_json_str = canonical_json(req.items)
        await self.db.execute(
            """
            INSERT INTO receipts (
                id, store_id, mode, customer_id, payment_mode, track,
                items_json, subtotal_paise, gst_paise, total_paise,
                prev_due_paise, new_due_paise, ledger_event_id, event_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                receipt_id,
                store_id,
                req.mode,
                customer_id,
                req.payment_mode,
                req.track,
                items_json_str,
                subtotal_paise,
                gst_paise,
                total_paise,
                prev_due_paise,
                new_due_paise,
                event_id,
                event_hash,
                now_ts,
            ),
        )

        # 9. Insert sync_outbox entry
        await self.db.execute(
            """
            INSERT INTO sync_outbox (event_id, status, attempts, last_error, updated_at)
            VALUES (?, 'pending', 0, NULL, ?)
            """,
            (event_id, now_ts),
        )

        # Commit SQLite WAL atomic transaction
        await self.db.commit()

        return CheckoutReceiptResponse(
            receipt_id=receipt_id,
            store_name=store_name,
            device_key=device_key,
            mode=req.mode,
            track=req.track,
            payment_mode=req.payment_mode,
            customer_name=customer_name,
            items=req.items,
            subtotal_paise=subtotal_paise,
            gst_paise=gst_paise,
            total_paise=total_paise,
            prev_due_paise=prev_due_paise,
            new_due_paise=new_due_paise,
            ledger_seq_id=ledger_seq_id,
            event_hash=event_hash,
            prev_hash=prev_hash,
            created_at=now_ts,
        )

    async def append_event(
        self,
        event_type: str,
        payload_dict: Dict[str, Any],
        store_id: str = "STORE-001",
        created_at: Optional[str] = None,
    ) -> Tuple[int, str, str]:
        """
        Appends a hash-chained event to ledger_events and queues sync_outbox row.
        Returns: (ledger_seq_id, event_id, event_hash)
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async append requires aiosqlite connection"
        ref_date = settings.DEMO_REFERENCE_DATE or "2026-11-23"
        now_ts = created_at or f"{ref_date}T{datetime.now(timezone.utc).strftime('%H:%M:%SZ')}"

        last_evt_cur = await self.db.execute(
            "SELECT event_hash FROM ledger_events ORDER BY seq_id DESC LIMIT 1"
        )
        last_evt = await last_evt_cur.fetchone()
        prev_hash = last_evt["event_hash"] if last_evt else ("0" * 64)

        event_prefix = event_type.replace("STOCK_IN_", "STK-").replace("RETURN_", "RET-")[:7]
        event_id = f"EVT-{event_prefix}-{uuid.uuid4().hex[:8].upper()}"
        canonical_payload = canonical_json(payload_dict)

        event_hash = compute_ledger_hash(
            prev_hash=prev_hash,
            event_type=event_type,
            canonical_payload=canonical_payload,
            created_at=now_ts,
            event_id=event_id,
        )

        evt_insert = await self.db.execute(
            """
            INSERT INTO ledger_events (
                event_id, event_type, store_id, payload_json, prev_hash, event_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (event_id, event_type, store_id, canonical_payload, prev_hash, event_hash, now_ts),
        )
        ledger_seq_id = evt_insert.lastrowid

        await self.db.execute(
            """
            INSERT INTO sync_outbox (event_id, status, attempts, last_error, updated_at)
            VALUES (?, 'pending', 0, NULL, ?)
            """,
            (event_id, now_ts),
        )
        return ledger_seq_id, event_id, event_hash

    async def commit_stock_intake(
        self,
        req: StockIntakeCommitRequest,
        store_id: str = "STORE-001",
        created_at: Optional[str] = None,
    ) -> StockIntakeResponse:
        """
        Contract E10: POST /api/v1/stock/intake/commit
        Atomically adds ocr, voice, barcode, or manual stock in base units,
        updating or creating sku_batches and updating master skus stock.
        Appends hash-chained STOCK_IN_OCR / STOCK_IN_MANUAL / STOCK_IN_VOICE ledger event.
        Returns StockIntakeResponse with radar_refreshed=True.
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async commit requires aiosqlite connection"
        ref_date = settings.DEMO_REFERENCE_DATE or "2026-11-23"
        now_ts = created_at or f"{ref_date}T{datetime.now(timezone.utc).strftime('%H:%M:%SZ')}"

        updated_sku_ids: List[str] = []
        total_base_qty = 0.0

        for item in req.items:
            sku_id = item.get("sku_id")
            sku_name = item.get("sku_name") or item.get("name")
            qty = float(item.get("qty", 1.0))
            unit = str(item.get("unit") or item.get("pack_unit") or "pcs").lower()
            batch_no = item.get("batch_no") or f"BAT-IN-{uuid.uuid4().hex[:6].upper()}"
            expiry_date = item.get("expiry_date") or "2027-12-31"
            mrp_paise = item.get("mrp_paise")
            distributor = item.get("distributor_name") or req.distributor_name or "Standard Distributor"

            # 1. Locate SKU
            sku_row = None
            if sku_id:
                cur = await self.db.execute("SELECT * FROM skus WHERE id = ?", (sku_id,))
                sku_row = await cur.fetchone()

            if not sku_row and sku_name:
                cur = await self.db.execute(
                    "SELECT * FROM skus WHERE LOWER(name) LIKE ? OR LOWER(hinglish_aliases_json) LIKE ?",
                    (f"%{sku_name.lower().strip()}%", f"%{sku_name.lower().strip()}%"),
                )
                sku_row = await cur.fetchone()

            if sku_row:
                target_sku_id = sku_row["id"]
                pack_unit = (sku_row["pack_unit"] or "").lower()
                pack_size = float(sku_row["pack_size"] or 1.0)
                base_unit = (sku_row["base_unit"] or "").lower()

                # Calculate base unit quantity
                if item.get("qty_base") is not None:
                    qty_base = float(item["qty_base"])
                elif unit == pack_unit and pack_size > 0:
                    qty_base = qty * pack_size
                elif unit == "kg" and base_unit == "g":
                    qty_base = qty * 1000.0
                elif unit == "peti" and pack_size > 0:
                    qty_base = qty * pack_size
                elif unit == "strip" and pack_size > 0:
                    qty_base = qty * pack_size
                elif unit == "coil" and pack_size > 0:
                    qty_base = qty * pack_size
                else:
                    qty_base = qty

                # Update master SKU stock
                await self.db.execute(
                    "UPDATE skus SET stock_base_qty = stock_base_qty + ? WHERE id = ?",
                    (qty_base, target_sku_id),
                )

                # Update or insert into sku_batches
                b_cur = await self.db.execute(
                    "SELECT id, qty_base FROM sku_batches WHERE sku_id = ? AND batch_no = ?",
                    (target_sku_id, batch_no),
                )
                existing_batch = await b_cur.fetchone()

                batch_mrp = mrp_paise or sku_row["mrp_paise"]
                if existing_batch:
                    await self.db.execute(
                        """
                        UPDATE sku_batches 
                        SET qty_base = qty_base + ?, expiry_date = COALESCE(?, expiry_date), returned_flag = 0 
                        WHERE id = ?
                        """,
                        (qty_base, expiry_date, existing_batch["id"]),
                    )
                else:
                    batch_id = f"BAT-{uuid.uuid4().hex[:8].upper()}"
                    await self.db.execute(
                        """
                        INSERT INTO sku_batches (
                            id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                        """,
                        (batch_id, target_sku_id, batch_no, expiry_date, qty_base, batch_mrp, distributor),
                    )

                updated_sku_ids.append(target_sku_id)
                total_base_qty += qty_base
            else:
                # If SKU doesn't exist, create it (Manual Stock Entry workflow)
                new_sku_id = sku_id or f"SKU-MANUAL-{uuid.uuid4().hex[:8].upper()}"
                base_unit = unit
                pack_unit = unit
                mrp = mrp_paise or 10000
                cost = item.get("cost_paise") or int(mrp * 0.8)
                gst = item.get("gst_rate_bps") or 500
                warranty = item.get("warranty_months") or 0
                aliases_json = json.dumps([sku_name.lower()] if sku_name else [])

                await self.db.execute(
                    """
                    INSERT INTO skus (
                        id, store_id, mode, name, hinglish_aliases_json, salt_name,
                        schedule_class, base_unit, pack_unit, pack_size, mrp_paise,
                        cost_paise, gst_rate_bps, warranty_months, barcode,
                        reorder_level, velocity_score, stock_base_qty
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        new_sku_id,
                        store_id,
                        req.mode,
                        sku_name or "New SKU",
                        aliases_json,
                        item.get("salt_name"),
                        item.get("schedule_class", "NONE"),
                        base_unit,
                        pack_unit,
                        1.0,
                        mrp,
                        cost,
                        gst,
                        warranty,
                        item.get("barcode"),
                        10.0,
                        75,
                        qty,
                    ),
                )
                batch_id = f"BAT-{uuid.uuid4().hex[:8].upper()}"
                await self.db.execute(
                    """
                    INSERT INTO sku_batches (
                        id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (batch_id, new_sku_id, batch_no, expiry_date, qty, mrp, distributor),
                )
                updated_sku_ids.append(new_sku_id)
                total_base_qty += qty

        # 2. Select Ledger Event Type
        source_lower = req.source.lower()
        if source_lower == "ocr":
            event_type = "STOCK_IN_OCR"
        elif source_lower == "voice":
            event_type = "STOCK_IN_VOICE"
        else:
            event_type = "STOCK_IN_MANUAL"

        payload_dict = {
            "source": req.source,
            "mode": req.mode,
            "invoice_no": req.invoice_no,
            "distributor_name": req.distributor_name,
            "item_count": len(req.items),
            "updated_sku_ids": list(set(updated_sku_ids)),
            "total_base_qty": total_base_qty,
        }

        # 3. Append to Ledger
        seq_id, event_id, event_hash = await self.append_event(
            event_type=event_type,
            payload_dict=payload_dict,
            store_id=store_id,
            created_at=now_ts,
        )

        await self.db.commit()

        return StockIntakeResponse(
            committed_count=len(req.items),
            ledger_seq_id=seq_id,
            event_hash=event_hash,
            updated_sku_ids=list(set(updated_sku_ids)),
            radar_refreshed=True,
        )

    async def mark_return_batch(
        self,
        sku_id: str,
        batch_no: str,
        qty: Optional[float] = None,
        unit: Optional[str] = None,
        store_id: str = "STORE-001",
        created_at: Optional[str] = None,
    ) -> Tuple[int, str, float]:
        """
        Handles E12 mark_return:
        - Sets returned_flag = 1 on sku_batches.
        - Deducts returned stock from master skus.
        - Appends RETURN_MARKED hash-chained ledger event.
        - Returns (ledger_seq_id, event_hash, updated_stock_base_qty).
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async action requires aiosqlite connection"

        b_cur = await self.db.execute(
            "SELECT id, qty_base FROM sku_batches WHERE sku_id = ? AND batch_no = ?",
            (sku_id, batch_no),
        )
        batch = await b_cur.fetchone()
        batch_qty = float(batch["qty_base"]) if batch else 0.0
        returned_qty = float(qty) if qty is not None else batch_qty

        if batch:
            await self.db.execute(
                "UPDATE sku_batches SET returned_flag = 1, qty_base = MAX(0.0, qty_base - ?) WHERE id = ?",
                (returned_qty, batch["id"]),
            )

        await self.db.execute(
            "UPDATE skus SET stock_base_qty = MAX(0.0, stock_base_qty - ?) WHERE id = ?",
            (returned_qty, sku_id),
        )

        s_cur = await self.db.execute("SELECT stock_base_qty FROM skus WHERE id = ?", (sku_id,))
        s_row = await s_cur.fetchone()
        new_stock = float(s_row["stock_base_qty"]) if s_row else 0.0

        payload = {
            "action": "mark_return",
            "sku_id": sku_id,
            "batch_no": batch_no,
            "qty_returned": returned_qty,
            "unit": unit or "base_unit",
            "remaining_stock": new_stock,
        }

        seq_id, _, event_hash = await self.append_event(
            event_type="RETURN_MARKED",
            payload_dict=payload,
            store_id=store_id,
            created_at=created_at,
        )

        await self.db.commit()
        return seq_id, event_hash, new_stock

    async def quick_restock_sku(
        self,
        sku_id: str,
        qty: float,
        unit: Optional[str] = None,
        batch_no: Optional[str] = None,
        store_id: str = "STORE-001",
        created_at: Optional[str] = None,
    ) -> Tuple[int, str, float]:
        """
        Handles E12 quick_restock:
        - 2-tap inline restock adds stock in base units.
        - Appends STOCK_IN_MANUAL hash-chained ledger event.
        - Returns (ledger_seq_id, event_hash, updated_stock_base_qty).
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async restock requires aiosqlite connection"

        s_cur = await self.db.execute(
            "SELECT pack_unit, pack_size, base_unit, mrp_paise FROM skus WHERE id = ?",
            (sku_id,),
        )
        s_row = await s_cur.fetchone()
        if not s_row:
            return 0, "", 0.0

        pack_unit = (s_row["pack_unit"] or "").lower()
        pack_size = float(s_row["pack_size"] or 1.0)
        unit_str = (unit or s_row["base_unit"]).lower()

        qty_base = qty * pack_size if unit_str == pack_unit and pack_size > 0 else qty

        await self.db.execute(
            "UPDATE skus SET stock_base_qty = stock_base_qty + ? WHERE id = ?",
            (qty_base, sku_id),
        )

        b_no = batch_no or f"BAT-RST-{uuid.uuid4().hex[:6].upper()}"
        b_cur = await self.db.execute(
            "SELECT id FROM sku_batches WHERE sku_id = ? AND batch_no = ?",
            (sku_id, b_no),
        )
        b_row = await b_cur.fetchone()
        if b_row:
            await self.db.execute(
                "UPDATE sku_batches SET qty_base = qty_base + ?, returned_flag = 0 WHERE id = ?",
                (qty_base, b_row["id"]),
            )
        else:
            b_id = f"BAT-{uuid.uuid4().hex[:8].upper()}"
            await self.db.execute(
                """
                INSERT INTO sku_batches (
                    id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag
                ) VALUES (?, ?, ?, '2028-12-31', ?, ?, 'Quick Restock Distributor', 0)
                """,
                (b_id, sku_id, b_no, qty_base, s_row["mrp_paise"]),
            )

        cur = await self.db.execute("SELECT stock_base_qty FROM skus WHERE id = ?", (sku_id,))
        new_stock = float((await cur.fetchone())["stock_base_qty"])

        payload = {
            "action": "quick_restock",
            "sku_id": sku_id,
            "qty_added": qty,
            "unit": unit or s_row["base_unit"],
            "qty_base_added": qty_base,
            "updated_stock": new_stock,
        }

        seq_id, _, event_hash = await self.append_event(
            event_type="STOCK_IN_MANUAL",
            payload_dict=payload,
            store_id=store_id,
            created_at=created_at,
        )

        await self.db.commit()
        return seq_id, event_hash, new_stock

    async def verify_hash_chain(self) -> LedgerVerifyResponse:
        """
        Cryptographically verifies the append-only SHA-256 hash chain across all ledger events.
        Detects any tampering with:
        - payload content
        - timestamp or event_type
        - sequence order / broken prev_hash links
        """
        assert isinstance(self.db, aiosqlite.Connection), "Async verify requires aiosqlite connection"

        cur = await self.db.execute(
            """
            SELECT seq_id, event_id, event_type, payload_json, prev_hash, event_hash, created_at
            FROM ledger_events
            ORDER BY seq_id ASC
            """
        )
        rows = await cur.fetchall()

        if not rows:
            return LedgerVerifyResponse(chain_valid=True, checked_count=0, broken_seq_id=None, events=[])

        records: List[LedgerEventRecord] = []
        for idx, r in enumerate(rows):
            seq_id = r["seq_id"]
            event_id = r["event_id"]
            event_type = r["event_type"]
            payload_json = r["payload_json"]
            prev_hash = r["prev_hash"]
            event_hash = r["event_hash"]
            created_at = r["created_at"]

            # 1. Verify prev_hash link
            expected_prev = "0" * 64 if idx == 0 else rows[idx - 1]["event_hash"]
            if prev_hash != expected_prev:
                return LedgerVerifyResponse(
                    chain_valid=False,
                    checked_count=idx,
                    broken_seq_id=seq_id,
                    error=f"Prev hash mismatch at seq_id {seq_id}: recorded {prev_hash} != expected {expected_prev}",
                    events=records,
                )

            # 2. Verify SHA-256 digest
            # Checks primary formula: SHA256(prev_hash + "|" + event_type + "|" + payload + "|" + created_at)
            calc_hash_v1 = hashlib.sha256(
                f"{prev_hash}|{event_type}|{payload_json}|{created_at}".encode("utf-8")
            ).hexdigest()

            # Checks secondary formula (with event_id, used by initial seed script)
            calc_hash_v2 = hashlib.sha256(
                f"{prev_hash}|{event_id}|{event_type}|{payload_json}|{created_at}".encode("utf-8")
            ).hexdigest()

            if event_hash != calc_hash_v1 and event_hash != calc_hash_v2:
                return LedgerVerifyResponse(
                    chain_valid=False,
                    checked_count=idx,
                    broken_seq_id=seq_id,
                    error=f"Cryptographic tamper detected at seq_id {seq_id}: recomputed hash != recorded {event_hash}",
                    events=records,
                )

            # Summarize payload
            try:
                p_dict = json.loads(payload_json)
                summary = (
                    f"{event_type}: {p_dict.get('action') or p_dict.get('receipt_id') or p_dict.get('customer_name', '')} "
                    f"Rs {p_dict.get('total_paise', 0) // 100}"
                ).strip()
            except Exception:
                summary = f"{event_type} event"

            records.append(
                LedgerEventRecord(
                    seq_id=seq_id,
                    event_id=event_id,
                    event_type=event_type,
                    payload_summary=summary,
                    prev_hash=prev_hash,
                    event_hash=event_hash,
                    created_at=created_at,
                )
            )

        return LedgerVerifyResponse(
            chain_valid=True,
            checked_count=len(rows),
            broken_seq_id=None,
            events=records,
        )

    # --- SYNCHRONOUS HELPERS (For direct test scripts & seed utilities) ---

    def verify_hash_chain_sync(self) -> LedgerVerifyResponse:
        """Synchronous version of verify_hash_chain for sqlite3 connection."""
        conn: sqlite3.Connection = self.db  # type: ignore
        cur = conn.cursor()
        cur.execute(
            """
            SELECT seq_id, event_id, event_type, payload_json, prev_hash, event_hash, created_at
            FROM ledger_events
            ORDER BY seq_id ASC
            """
        )
        rows = cur.fetchall()

        if not rows:
            return LedgerVerifyResponse(chain_valid=True, checked_count=0, broken_seq_id=None, events=[])

        records: List[LedgerEventRecord] = []
        for idx, r in enumerate(rows):
            seq_id, event_id, event_type, payload_json, prev_hash, event_hash, created_at = r

            expected_prev = "0" * 64 if idx == 0 else rows[idx - 1][5]
            if prev_hash != expected_prev:
                return LedgerVerifyResponse(
                    chain_valid=False,
                    checked_count=idx,
                    broken_seq_id=seq_id,
                    error=f"Prev hash mismatch at seq_id {seq_id}: recorded {prev_hash} != expected {expected_prev}",
                    events=records,
                )

            calc_hash_v1 = hashlib.sha256(
                f"{prev_hash}|{event_type}|{payload_json}|{created_at}".encode("utf-8")
            ).hexdigest()
            calc_hash_v2 = hashlib.sha256(
                f"{prev_hash}|{event_id}|{event_type}|{payload_json}|{created_at}".encode("utf-8")
            ).hexdigest()

            if event_hash != calc_hash_v1 and event_hash != calc_hash_v2:
                return LedgerVerifyResponse(
                    chain_valid=False,
                    checked_count=idx,
                    broken_seq_id=seq_id,
                    error=f"Cryptographic tamper detected at seq_id {seq_id}: recomputed hash != recorded {event_hash}",
                    events=records,
                )

            records.append(
                LedgerEventRecord(
                    seq_id=seq_id,
                    event_id=event_id,
                    event_type=event_type,
                    payload_summary=f"{event_type} seq {seq_id}",
                    prev_hash=prev_hash,
                    event_hash=event_hash,
                    created_at=created_at,
                )
            )

        return LedgerVerifyResponse(chain_valid=True, checked_count=len(rows), broken_seq_id=None, events=records)
