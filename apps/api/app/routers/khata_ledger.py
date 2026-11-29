"""
VyaparVoice v2.0 - Khata Customers, Cryptographic Ledger, and Dual-Track Receipts Router.
Contract Version: v1.0 (Endpoints E13, E14, E15, W6, R3, C1, C2, C4).
"""

import json
from typing import List, Optional, Literal
import aiosqlite
from fastapi import APIRouter, Depends, Query, Path
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from apps.api.app.core.database import get_db
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.services.auth_service import verify_session_token, DEFAULT_STORE_ID
from apps.api.app.services.ledger_service import (
    LedgerService,
    LedgerVerifyResponse,
    CheckoutReceiptResponse,
    ReceiptTrack,
)
from apps.api.app.services.unit_fefo_engine import calculate_gst_split

router = APIRouter(prefix="/api/v1", tags=["khata_ledger"])
security = HTTPBearer(auto_error=False)


# --- SCHEMAS ---

class KhataCustomer(BaseModel):
    customer_id: str
    name: str
    phone: Optional[str] = None
    balance_paise: int = 0
    last_tx_at: Optional[str] = None
    whatsapp_reminder_text: Optional[str] = None


class KhataListResponse(BaseModel):
    customers: List[KhataCustomer] = Field(default_factory=list)
    total_receivable_paise: int = 0


async def get_khata_store_id(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> str:
    """Extracts store_id from bearer token; defaults to STORE-001."""
    if credentials and credentials.credentials:
        try:
            payload = verify_session_token(credentials.credentials)
            return payload.get("store_id") or payload.get("sub") or DEFAULT_STORE_ID
        except Exception:
            pass
    return DEFAULT_STORE_ID


# --- ENDPOINTS E13, E14, E15 ---

@router.get(
    "/khata/customers",
    response_model=KhataListResponse,
    summary="E13: Search customer Khatas with prefilled WhatsApp reminder text",
)
async def get_khata_customers(
    search: Optional[str] = Query(None, description="Search by customer name or phone"),
    store_id: str = Depends(get_khata_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> KhataListResponse:
    """
    Contract E13: GET /api/v1/khata/customers
    Searches customer Khatas for the store. Returns balances in integer paise
    along with prefilled WhatsApp payment reminder strings.
    """
    query = """
        SELECT id, name, phone, balance_paise, last_tx_at
        FROM khata_customers
        WHERE store_id = ?
    """
    params = [store_id]

    if search and search.strip():
        term = f"%{search.strip().lower()}%"
        query += " AND (LOWER(name) LIKE ? OR phone LIKE ?)"
        params.extend([term, term])

    query += " ORDER BY balance_paise DESC, name ASC"

    cur = await db.execute(query, params)
    rows = await cur.fetchall()

    customers: List[KhataCustomer] = []
    total_receivable = 0

    for r in rows:
        bal = int(r["balance_paise"] or 0)
        if bal > 0:
            total_receivable += bal

        bal_rs = bal / 100.0
        reminder = (
            f"Namaste {r['name']} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. "
            f"Kripya UPI ya cash se bhugtan karein. Dhanyawad!"
        )

        customers.append(
            KhataCustomer(
                customer_id=r["id"],
                name=r["name"],
                phone=r["phone"],
                balance_paise=bal,
                last_tx_at=r["last_tx_at"],
                whatsapp_reminder_text=reminder,
            )
        )

    return KhataListResponse(
        customers=customers,
        total_receivable_paise=total_receivable,
    )


@router.get(
    "/ledger/events",
    response_model=LedgerVerifyResponse,
    summary="E14: Inspect and cryptographically verify SHA-256 hash-chained event ledger",
)
async def get_ledger_events(
    limit: int = Query(50, description="Max events to return"),
    verify_chain: bool = Query(True, description="Whether to execute cryptographic SHA-256 audit"),
    store_id: str = Depends(get_khata_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> LedgerVerifyResponse:
    """
    Contract E14: GET /api/v1/ledger/events
    Returns cryptographic SHA-256 hash-chain verification response across all events.
    Verifies chain_valid, checked_count, and flags any broken_seq_id on tampering.
    """
    service = LedgerService(db)
    res = await service.verify_hash_chain()

    # If limit specified, slice events while preserving verification results
    if limit and len(res.events) > limit:
        res.events = res.events[-limit:]

    return res


@router.get(
    "/receipts/{receipt_id}",
    response_model=CheckoutReceiptResponse,
    summary="E15: Fetch Dual-Track (Pakka GST vs Estimate) receipt with cryptographic ledger hash",
)
async def get_receipt_by_id(
    receipt_id: str = Path(..., description="Receipt ID to retrieve"),
    track: Optional[ReceiptTrack] = Query(None, description="Toggle between gst_pakka and estimate"),
    store_id: str = Depends(get_khata_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> CheckoutReceiptResponse:
    """
    Contract E15: GET /api/v1/receipts/{receipt_id}
    Retrieves printable thermal receipt and supports Dual-Track toggling
    between Pakka GST invoice and Estimate slip while preserving total paise.
    """
    cur = await db.execute("SELECT * FROM receipts WHERE id = ?", (receipt_id,))
    row = await cur.fetchone()

    if not row:
        raise VyaparAppException(
            status_code=404,
            code="RECEIPT_NOT_FOUND",
            message=f"Receipt with ID '{receipt_id}' was not found.",
        )

    # Fetch store info
    s_cur = await db.execute("SELECT shop_name, device_key FROM stores WHERE id = ?", (row["store_id"],))
    store_row = await s_cur.fetchone()
    store_name = store_row["shop_name"] if store_row else "Shree Ganesh Retail and Medical"
    device_key = store_row["device_key"] if store_row else "EDL-POS-JAIPUR-04"

    # Fetch customer name if present
    customer_name = None
    if row["customer_id"]:
        c_cur = await db.execute("SELECT name FROM khata_customers WHERE id = ?", (row["customer_id"],))
        c_row = await c_cur.fetchone()
        if c_row:
            customer_name = c_row["name"]

    # Parse items JSON
    try:
        items = json.loads(row["items_json"])
    except Exception:
        items = []

    # Dual-track financial breakdown
    target_track: ReceiptTrack = track or row["track"]

    if track and track != row["track"]:
        # Recalculate subtotal and GST split for requested track
        subtotal_paise, gst_paise, total_paise = calculate_gst_split(items, track=target_track)
    else:
        subtotal_paise = int(row["subtotal_paise"])
        gst_paise = int(row["gst_paise"])
        total_paise = int(row["total_paise"])

    # Fetch ledger event sequence ID and prev hash
    evt_cur = await db.execute(
        "SELECT seq_id, prev_hash FROM ledger_events WHERE event_id = ?",
        (row["ledger_event_id"],),
    )
    evt_row = await evt_cur.fetchone()
    ledger_seq_id = int(evt_row["seq_id"]) if evt_row else 1
    prev_hash = evt_row["prev_hash"] if evt_row else ("0" * 64)

    return CheckoutReceiptResponse(
        receipt_id=row["id"],
        store_name=store_name,
        device_key=device_key,
        mode=row["mode"],
        track=target_track,
        payment_mode=row["payment_mode"],
        customer_name=customer_name,
        items=items,
        subtotal_paise=subtotal_paise,
        gst_paise=gst_paise,
        total_paise=total_paise,
        prev_due_paise=int(row["prev_due_paise"] or 0),
        new_due_paise=int(row["new_due_paise"] or 0),
        ledger_seq_id=ledger_seq_id,
        event_hash=row["event_hash"] or "",
        prev_hash=prev_hash,
        created_at=row["created_at"],
    )
