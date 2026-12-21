"""
VyaparVoice v2.0 - Khata Customers, Cryptographic Ledger, and Dual-Track Receipts Router.
Contract Version: v1.0 (Endpoints E13, E14, E15, W6, R3, C1, C2, C4).
"""

import base64
import json
import uuid
from typing import List, Optional, Tuple
from fastapi import APIRouter, Depends, Query, Path
from pydantic import BaseModel, Field

from apps.api.app.core.clock import Clock
from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.mocks.voice_ocr_stubs import StoreMode, PaymentMode
from apps.api.app.services.catalog_service import _tenant_where_clause
from apps.api.app.services.ledger_service import (
    LedgerService,
    LedgerVerifyResponse,
    CheckoutReceiptResponse,
    ReceiptTrack,
)
from apps.api.app.services.unit_fefo_engine import calculate_gst_split

router = APIRouter(prefix="/api/v1", tags=["khata_ledger"])


def _ts_to_str(val) -> Optional[str]:
    if val is None:
        return None
    if hasattr(val, "isoformat"):
        return val.isoformat()
    return str(val)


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


class ReceiptSummary(BaseModel):
    id: str
    created_at: str
    customer_name: Optional[str] = None
    payment_mode: PaymentMode
    total_paise: int
    mode: StoreMode
    track: ReceiptTrack
    client_receipt_id: Optional[str] = None


class ReceiptListResponse(BaseModel):
    receipts: List[ReceiptSummary] = Field(default_factory=list)
    next_cursor: Optional[str] = None
    has_more: bool = False


def _encode_receipt_cursor(created_at: str, receipt_id: str) -> str:
    raw = json.dumps({"created_at": created_at, "id": receipt_id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii").rstrip("=")


def _decode_receipt_cursor(cursor: str) -> Tuple[str, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        created_at = payload["created_at"]
        receipt_id = payload["id"]
        if not isinstance(created_at, str) or not isinstance(receipt_id, str) or not created_at or not receipt_id:
            raise ValueError("Invalid cursor fields")
        return created_at, receipt_id
    except Exception:
        raise VyaparAppException(
            status_code=422,
            code="INVALID_CURSOR",
            message="Invalid pagination cursor",
        )


# --- ENDPOINTS E13, E14, E15 ---

@router.get(
    "/khata/customers",
    response_model=KhataListResponse,
    summary="E13: Search customer Khatas with prefilled WhatsApp reminder text",
)
async def get_khata_customers(
    search: Optional[str] = Query(None, description="Search by customer name or phone"),
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> KhataListResponse:
    """
    Contract E13: GET /api/v1/khata/customers
    Searches customer Khatas for the shop. Returns balances in integer paise
    along with prefilled WhatsApp payment reminder strings.
    """
    tenant_sql, tenant_params = _tenant_where_clause(current_shop.id)
    query = f"""
        SELECT id, name, phone, balance_paise, last_tx_at
        FROM khata_customers
        WHERE {tenant_sql}
    """
    params = list(tenant_params)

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
                last_tx_at=_ts_to_str(r["last_tx_at"]),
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
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> LedgerVerifyResponse:
    """
    Contract E14: GET /api/v1/ledger/events
    Returns cryptographic SHA-256 hash-chain verification response across this shop's events.
    Verifies chain_valid, checked_count, and flags any broken_seq_id on tampering.
    """
    service = LedgerService(db)
    res = await service.verify_hash_chain(store_id=current_shop.id, shop_id=current_shop.id)

    # If limit specified, slice events while preserving verification results
    if limit and len(res.events) > limit:
        res.events = res.events[-limit:]

    return res


@router.get(
    "/ledger/verify",
    response_model=LedgerVerifyResponse,
    summary="Cryptographically verify ONLY the authenticated shop's SHA-256 ledger hash chain",
)
async def verify_ledger_chain(
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> LedgerVerifyResponse:
    """
    GET /api/v1/ledger/verify
    Validates ONLY current_shop.id's SHA-256 hash-chained ledger events.
    """
    service = LedgerService(db)
    return await service.verify_hash_chain(store_id=current_shop.id, shop_id=current_shop.id)


@router.get(
    "/receipts",
    response_model=ReceiptListResponse,
    summary="List shop-scoped receipts (newest first, cursor-paginated, filterable)",
)
async def list_receipts(
    limit: int = Query(20, ge=1, le=100, description="Max receipts per page"),
    cursor: Optional[str] = Query(None, description="Opaque pagination cursor"),
    mode: Optional[str] = Query(None, description="Filter by trade mode: kirana, medical, electrical"),
    payment_mode: Optional[str] = Query(None, description="Filter by payment mode: cash, upi, udhaar"),
    date_from: Optional[str] = Query(None, description="Filter created_at >= date (YYYY-MM-DD or ISO)"),
    date_to: Optional[str] = Query(None, description="Filter created_at <= date (YYYY-MM-DD or ISO)"),
    search: Optional[str] = Query(None, description="Search by customer name or receipt id"),
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> ReceiptListResponse:
    """
    Lists bills/receipts strictly scoped to the authenticated shop, ordered newest first.
    Supports cursor pagination and optional filtering by mode, payment_mode, date range, and search.
    """
    r_tenant_sql, r_tenant_params = _tenant_where_clause(current_shop.id, alias="r")
    kc_tenant_sql, kc_tenant_params = _tenant_where_clause(current_shop.id, alias="kc")
    where_clauses: List[str] = [r_tenant_sql]
    params: List[object] = [*kc_tenant_params, *r_tenant_params]

    if mode and mode.strip() and mode.strip().lower() != "all":
        norm_mode = mode.strip().lower()
        if norm_mode not in ("kirana", "medical", "electrical"):
            raise VyaparAppException(
                status_code=422,
                code="INVALID_MODE",
                message=f"Invalid mode '{mode}'. Must be kirana, medical, or electrical.",
            )
        where_clauses.append("r.mode = ?")
        params.append(norm_mode)

    if payment_mode and payment_mode.strip() and payment_mode.strip().lower() != "all":
        norm_pm = payment_mode.strip().lower()
        if norm_pm not in ("cash", "upi", "udhaar"):
            raise VyaparAppException(
                status_code=422,
                code="INVALID_PAYMENT_MODE",
                message=f"Invalid payment_mode '{payment_mode}'. Must be cash, upi, or udhaar.",
            )
        where_clauses.append("r.payment_mode = ?")
        params.append(norm_pm)

    if date_from and date_from.strip():
        df = date_from.strip()
        if len(df) == 10:
            where_clauses.append("substr(CAST(r.created_at AS TEXT), 1, 10) >= ?")
        else:
            where_clauses.append("r.created_at >= ?")
        params.append(df)

    if date_to and date_to.strip():
        dt = date_to.strip()
        if len(dt) == 10:
            where_clauses.append("substr(CAST(r.created_at AS TEXT), 1, 10) <= ?")
        else:
            where_clauses.append("r.created_at <= ?")
        params.append(dt)

    if search and search.strip():
        term = f"%{search.strip().lower()}%"
        where_clauses.append(
            "(LOWER(COALESCE(kc.name, r.customer_name, '')) LIKE ? OR LOWER(r.id) LIKE ?)"
        )
        params.extend([term, term])

    if cursor and cursor.strip():
        cursor_created_at, cursor_id = _decode_receipt_cursor(cursor.strip())
        where_clauses.append("(r.created_at < ? OR (r.created_at = ? AND r.id < ?))")
        params.extend([cursor_created_at, cursor_created_at, cursor_id])

    where_sql = " AND ".join(where_clauses)
    query = f"""
        SELECT
            r.id,
            r.created_at,
            COALESCE(kc.name, r.customer_name) AS resolved_customer_name,
            r.payment_mode,
            r.total_paise,
            r.mode,
            r.track,
            r.client_receipt_id
        FROM receipts r
        LEFT JOIN khata_customers kc
            ON kc.id = r.customer_id AND {kc_tenant_sql}
        WHERE {where_sql}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ?
    """
    params.append(limit + 1)

    cur = await db.execute(query, params)
    rows = await cur.fetchall()

    has_more = len(rows) > limit
    page_rows = rows[:limit]

    receipts = [
        ReceiptSummary(
            id=r["id"],
            created_at=_ts_to_str(r["created_at"]) or "",
            customer_name=r["resolved_customer_name"],
            payment_mode=r["payment_mode"],
            total_paise=int(r["total_paise"]),
            mode=r["mode"],
            track=r["track"],
            client_receipt_id=r["client_receipt_id"],
        )
        for r in page_rows
    ]

    next_cursor: Optional[str] = None
    if has_more and page_rows:
        last_row = page_rows[-1]
        next_cursor = _encode_receipt_cursor(_ts_to_str(last_row["created_at"]) or "", last_row["id"])

    return ReceiptListResponse(
        receipts=receipts,
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get(
    "/receipts/{receipt_id}",
    response_model=CheckoutReceiptResponse,
    summary="E15: Fetch Dual-Track (Pakka GST vs Estimate) receipt with cryptographic ledger hash",
)
async def get_receipt_by_id(
    receipt_id: str = Path(..., description="Receipt ID to retrieve"),
    track: Optional[ReceiptTrack] = Query(None, description="Toggle between gst_pakka and estimate"),
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> CheckoutReceiptResponse:
    """
    Contract E15: GET /api/v1/receipts/{receipt_id}
    Retrieves printable thermal receipt and supports Dual-Track toggling
    between Pakka GST invoice and Estimate slip while preserving total paise.
    """
    tenant_sql, tenant_params = _tenant_where_clause(current_shop.id)
    cur = await db.execute(
        f"SELECT * FROM receipts WHERE id = ? AND {tenant_sql}",
        [receipt_id, *tenant_params],
    )
    row = await cur.fetchone()

    if not row:
        raise VyaparAppException(
            status_code=404,
            code="RECEIPT_NOT_FOUND",
            message=f"Receipt with ID '{receipt_id}' was not found.",
        )

    # Fetch store/shop info
    s_cur = await db.execute("SELECT shop_name, device_key FROM stores WHERE id = ?", (current_shop.id,))
    store_row = await s_cur.fetchone()
    store_name = (
        (store_row["shop_name"] if store_row and store_row["shop_name"] else None)
        or current_shop.shop_name
        or "Shree Ganesh Retail and Medical"
    )
    device_key = store_row["device_key"] if store_row and store_row["device_key"] else "EDL-POS-JAIPUR-04"

    # Fetch customer name if present (Khata customer -> receipts.customer_name -> ledger payload fallback)
    customer_name = None
    if row["customer_id"]:
        c_cur = await db.execute(
            f"SELECT name FROM khata_customers WHERE id = ? AND {tenant_sql}",
            [row["customer_id"], *tenant_params],
        )
        c_row = await c_cur.fetchone()
        if c_row:
            customer_name = c_row["name"]
    if customer_name is None and "customer_name" in row.keys():
        customer_name = row["customer_name"]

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

    # Fetch ledger event sequence ID, prev hash, and payload fallback (scoped to shop)
    evt_cur = await db.execute(
        f"SELECT seq_id, prev_hash, payload_json FROM ledger_events WHERE event_id = ? AND {tenant_sql}",
        [row["ledger_event_id"], *tenant_params],
    )
    evt_row = await evt_cur.fetchone()
    ledger_seq_id = int(evt_row["seq_id"]) if evt_row else 1
    prev_hash = evt_row["prev_hash"] if evt_row else ("0" * 64)
    if customer_name is None and evt_row and evt_row["payload_json"]:
        try:
            customer_name = json.loads(evt_row["payload_json"]).get("customer_name")
        except Exception:
            customer_name = None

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
        created_at=_ts_to_str(row["created_at"]) or "",
        short_hash=(row["event_hash"] or "")[:8],
    )


@router.post(
    "/khata/customers",
    response_model=KhataCustomer,
    summary="Create or ensure a Khata customer in the online shop database",
)
async def create_khata_customer(
    req: CreateKhataCustomerRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> KhataCustomer:
    clean_name = req.name.strip()
    if not clean_name:
        raise VyaparAppException(
            code="CUSTOMER_NAME_REQUIRED",
            status_code=422,
            message="Customer name is required",
        )

    now_ts = Clock.now_iso()
    shop_id = current_shop.id
    tenant_sql, tenant_params = _tenant_where_clause(shop_id)

    # Check if a customer with the same phone or clean name already exists in this shop
    if req.phone and req.phone.strip():
        cur = await db.execute(
            f"SELECT * FROM khata_customers WHERE {tenant_sql} AND phone = ?",
            [*tenant_params, req.phone.strip()],
        )
        existing = await cur.fetchone()
        if existing:
            bal_rs = (existing["balance_paise"] or 0) / 100.0
            return KhataCustomer(
                customer_id=existing["id"],
                name=existing["name"],
                phone=existing["phone"],
                balance_paise=existing["balance_paise"] or 0,
                last_tx_at=_ts_to_str(existing["last_tx_at"]),
                whatsapp_reminder_text=f"Namaste {existing['name']} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. Dhanyawad!",
            )

    cur = await db.execute(
        f"SELECT * FROM khata_customers WHERE {tenant_sql} AND LOWER(TRIM(name)) = ?",
        [*tenant_params, clean_name.lower()],
    )
    existing_by_name = await cur.fetchone()
    if existing_by_name:
        bal_rs = (existing_by_name["balance_paise"] or 0) / 100.0
        return KhataCustomer(
            customer_id=existing_by_name["id"],
            name=existing_by_name["name"],
            phone=existing_by_name["phone"],
            balance_paise=existing_by_name["balance_paise"] or 0,
            last_tx_at=_ts_to_str(existing_by_name["last_tx_at"]),
            whatsapp_reminder_text=f"Namaste {existing_by_name['name']} ji, aapka VyaparVoice khata baaki Rs {bal_rs:.2f} hai. Dhanyawad!",
        )

    cust_id = f"KHATA-CUST-{uuid.uuid4().hex[:6].upper()}"
    balance_paise = max(0, int(req.balance_paise or 0))

    await db.execute(
        """
        INSERT INTO khata_customers (id, shop_id, store_id, name, phone, balance_paise, last_tx_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (cust_id, shop_id, shop_id, clean_name, req.phone.strip() if req.phone else None, balance_paise, now_ts),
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
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> CustomerTransactionResponse:
    now_ts = Clock.now_iso()
    shop_id = current_shop.id
    tenant_sql, tenant_params = _tenant_where_clause(shop_id)

    cur = await db.execute(
        f"SELECT id, name, balance_paise FROM khata_customers WHERE id = ? AND {tenant_sql}",
        [customer_id, *tenant_params],
    )
    cust = await cur.fetchone()
    if not cust:
        raise VyaparAppException(
            code="CUSTOMER_NOT_FOUND",
            status_code=404,
            message=f"Customer '{customer_id}' not found in shop '{shop_id}'",
        )

    prev_balance = int(cust["balance_paise"] or 0)
    abs_amt = abs(int(req.amount_paise))

    if req.tx_type.lower() in ("payment", "jama"):
        new_balance = max(0, prev_balance - abs_amt)
    else:
        new_balance = prev_balance + abs_amt

    await db.execute(
        f"UPDATE khata_customers SET balance_paise = ?, last_tx_at = ? WHERE id = ? AND {tenant_sql}",
        [new_balance, now_ts, customer_id, *tenant_params],
    )

    service = LedgerService(db)
    ledger_seq_id, _event_id, event_hash = await service.append_event(
        event_type="CUSTOMER_TRANSACTION",
        payload_dict={
            "customer_id": customer_id,
            "customer_name": cust["name"],
            "tx_type": req.tx_type,
            "amount_paise": abs_amt,
            "prev_balance_paise": prev_balance,
            "new_balance_paise": new_balance,
            "note": req.note,
        },
        store_id=shop_id,
        shop_id=shop_id,
        created_at=now_ts,
    )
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
