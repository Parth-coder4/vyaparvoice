"""
VyaparVoice v2.0 - Khata Customers, Cryptographic Ledger, and Dual-Track Receipts Router.
Contract Version: v1.0 (Endpoints E13, E14, E15, W6, R3, C1, C2, C4).
"""

import json
import uuid
from typing import List, Optional, Literal
import aiosqlite
from fastapi import APIRouter, Depends, Query, Path
from pydantic import BaseModel, Field

from apps.api.app.core.clock import Clock
from apps.api.app.core.database import get_db
from apps.api.app.core.security import get_current_store_id
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.services.ledger_service import (
    LedgerService,
    LedgerVerifyResponse,
    CheckoutReceiptResponse,
    ReceiptTrack,
    canonical_json,
    compute_ledger_hash,
)
from apps.api.app.services.unit_fefo_engine import calculate_gst_split

router = APIRouter(prefix="/api/v1", tags=["khata_ledger"])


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


class CreateKhataCustomerRequest(BaseModel):
    name: str
    phone: Optional[str] = None
    balance_paise: int = 0
    note: Optional[str] = None


class CustomerTransactionRequest(BaseModel):
    amount_paise: int
    tx_type: str = "udhaar"
    note: Optional[str] = None


class CustomerTransactionResponse(BaseModel):
    customer_id: str
    name: str
    prev_balance_paise: int
    new_balance_paise: int
    amount_paise: int
    tx_type: str
    ledger_seq_id: Optional[int] = None
    event_hash: Optional[str] = None
    timestamp: str


# --- ENDPOINTS E13, E14, E15 ---

@router.get(
    "/khata/customers",
    response_model=KhataListResponse,
    summary="E13: Search customer Khatas with prefilled WhatsApp reminder text",
)
async def get_khata_customers(
    search: Optional[str] = Query(None, description="Search by customer name or phone"),
    store_id: str = Depends(get_current_store_id),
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
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> LedgerVerifyResponse:
    """
    Contract E14: GET /api/v1/ledger/events
    Returns cryptographic SHA-256 hash-chain verification response across all events.
    Verifies chain_valid, checked_count, and flags any broken_seq_id on tampering.
    """
    service = LedgerService(db)
    res = await service.verify_hash_chain(store_id=store_id)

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
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> CheckoutReceiptResponse:
    """
    Contract E15: GET /api/v1/receipts/{receipt_id}
    Retrieves printable thermal receipt and supports Dual-Track toggling
    between Pakka GST invoice and Estimate slip while preserving total paise.
    """
    cur = await db.execute("SELECT * FROM receipts WHERE id = ?", (receipt_id,))
    row = await cur.fetchone()

    if not row or row["store_id"] != store_id:
        raise VyaparAppException(
            status_code=404,
            code="RECEIPT_NOT_FOUND",
            message=f"Receipt with ID '{receipt_id}' was not found.",
        )

    # Fetch store info
    s_cur = await db.execute("SELECT shop_name, device_key FROM stores WHERE id = ?", (row["store_id"],))
    store_row = await s_cur.fetchone()
    store_name = store_row["shop_name"] if store_row and store_row["shop_name"] else "Shree Ganesh Retail and Medical"
    device_key = store_row["device_key"] if store_row and store_row["device_key"] else "EDL-POS-JAIPUR-04"

    # Fetch customer name if present
    customer_name = None
    if row["customer_id"]:
        c_cur = await db.execute(
            "SELECT name FROM khata_customers WHERE id = ? AND store_id = ?",
            (row["customer_id"], row["store_id"]),
        )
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
        short_hash=(row["event_hash"] or "")[:8],
    )


@router.post(
    "/khata/customers",
    response_model=KhataCustomer,
    summary="Create or ensure a Khata customer in the online store database",
)
async def create_khata_customer(
    req: CreateKhataCustomerRequest,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> KhataCustomer:
    clean_name = req.name.strip()
    if not clean_name:
        raise VyaparAppException(
            code="CUSTOMER_NAME_REQUIRED",
            status_code=422,
            message="Customer name is required",
        )

    now_ts = Clock.now_iso()

    # Check if a customer with the same phone or clean name already exists in this store
    if req.phone and req.phone.strip():
        cur = await db.execute(
            "SELECT * FROM khata_customers WHERE store_id = ? AND phone = ?",
            (store_id, req.phone.strip()),
        )
        existing = await cur.fetchone()
        if existing:
            bal_rs = (existing["balance_paise"] or 0) / 100.0
            return KhataCustomer(
                customer_id=existing["id"],
                name=existing["name"],
                phone=existing["phone"],
                balance_paise=existing["balance_paise"] or 0,
                last_tx_at=existing["last_tx_at"],
                whatsapp_reminder_text=f"Namaste {existing['name']} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. Dhanyawad!",
            )

    cur = await db.execute(
        "SELECT * FROM khata_customers WHERE store_id = ? AND LOWER(TRIM(name)) = ?",
        (store_id, clean_name.lower()),
    )
    existing_by_name = await cur.fetchone()
    if existing_by_name:
        bal_rs = (existing_by_name["balance_paise"] or 0) / 100.0
        return KhataCustomer(
            customer_id=existing_by_name["id"],
            name=existing_by_name["name"],
            phone=existing_by_name["phone"],
            balance_paise=existing_by_name["balance_paise"] or 0,
            last_tx_at=existing_by_name["last_tx_at"],
            whatsapp_reminder_text=f"Namaste {existing_by_name['name']} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. Dhanyawad!",
        )

    cust_id = f"KHATA-CUST-{uuid.uuid4().hex[:6].upper()}"
    balance_paise = max(0, int(req.balance_paise or 0))

    await db.execute(
        """
        INSERT INTO khata_customers (id, store_id, name, phone, balance_paise, last_tx_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (cust_id, store_id, clean_name, req.phone.strip() if req.phone else None, balance_paise, now_ts),
    )
    await db.commit()

    bal_rs = balance_paise / 100.0
    return KhataCustomer(
        customer_id=cust_id,
        name=clean_name,
        phone=req.phone.strip() if req.phone else None,
        balance_paise=balance_paise,
        last_tx_at=now_ts,
        whatsapp_reminder_text=f"Namaste {clean_name} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. Dhanyawad!",
    )


@router.post(
    "/khata/customers/{customer_id}/transaction",
    response_model=CustomerTransactionResponse,
    summary="Record a direct customer Udhaar or Jama transaction in the online ledger",
)
async def record_customer_transaction(
    customer_id: str = Path(..., description="Target customer ID"),
    req: CustomerTransactionRequest = ...,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> CustomerTransactionResponse:
    now_ts = Clock.now_iso()
    cur = await db.execute(
        "SELECT id, name, balance_paise FROM khata_customers WHERE id = ? AND store_id = ?",
        (customer_id, store_id),
    )
    cust = await cur.fetchone()
    if not cust:
        raise VyaparAppException(
            code="CUSTOMER_NOT_FOUND",
            status_code=404,
            message=f"Customer '{customer_id}' not found in store '{store_id}'",
        )

    prev_balance = int(cust["balance_paise"] or 0)
    abs_amt = abs(int(req.amount_paise))

    if req.tx_type.lower() in ("payment", "jama"):
        new_balance = max(0, prev_balance - abs_amt)
    else:
        new_balance = prev_balance + abs_amt

    await db.execute(
        "UPDATE khata_customers SET balance_paise = ?, last_tx_at = ? WHERE id = ? AND store_id = ?",
        (new_balance, now_ts, customer_id, store_id),
    )

    last_evt_cur = await db.execute(
        "SELECT event_hash FROM ledger_events WHERE store_id = ? ORDER BY seq_id DESC LIMIT 1",
        (store_id,),
    )
    last_row = await last_evt_cur.fetchone()
    prev_hash = last_row["event_hash"] if last_row and last_row["event_hash"] else ("0" * 64)

    event_id = f"EVT-TX-{uuid.uuid4().hex[:8].upper()}"
    canonical_payload = canonical_json({
        "customer_id": customer_id,
        "customer_name": cust["name"],
        "tx_type": req.tx_type,
        "amount_paise": abs_amt,
        "prev_balance_paise": prev_balance,
        "new_balance_paise": new_balance,
        "note": req.note,
    })
    event_hash = compute_ledger_hash(
        prev_hash=prev_hash,
        event_type="CUSTOMER_TRANSACTION",
        canonical_payload=canonical_payload,
        created_at=now_ts,
        event_id=event_id,
        store_id=store_id,
        version=2,
    )

    ins = await db.execute(
        """
        INSERT INTO ledger_events (
            event_id, event_type, store_id, payload_json, prev_hash, event_hash, hash_version, created_at
        ) VALUES (?, 'CUSTOMER_TRANSACTION', ?, ?, ?, ?, 2, ?)
        """,
        (event_id, store_id, canonical_payload, prev_hash, event_hash, now_ts),
    )
    ledger_seq_id = ins.lastrowid
    await db.commit()

    return CustomerTransactionResponse(
        customer_id=customer_id,
        name=cust["name"],
        prev_balance_paise=prev_balance,
        new_balance_paise=new_balance,
        amount_paise=abs_amt,
        tx_type=req.tx_type,
        ledger_seq_id=ledger_seq_id,
        event_hash=event_hash,
        timestamp=now_ts,
    )
