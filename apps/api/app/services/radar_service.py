"""
VyaparVoice v2.0 - Inventory Radar and Expiry FEFO Service.
Contract Version: v1.0 (FEAT-2, E11, E12, W5, R2, R3, C2, C3, C4).

Capabilities:
1. Days left calculated strictly against DEMO_REFERENCE_DATE (2026-11-23).
2. Filter alerts by mode: all | kirana | medical | electrical.
3. Expiry alerts within 30-day window:
   - Azithral 500 AZ-42: 18 days left (Exp 2026-12-11)
   - Amoxicillin 250 DT AMX-11: 26 days left (Exp 2026-12-19)
4. Low stock alerts (stock_base_qty <= reorder_level):
   - Kirana: Aashirvaad Shudh Chakki Atta 5kg (velocity 90, margin ~12.2%)
   - Medical: Calpol 650 Tablet (velocity 94, margin ~25.0%)
   - Electrical: Havells 16A MCB (velocity 85, margin ~20.5%)
5. Radar Actions:
   - mark_return: sets returned_flag=1 on batch, deducts stock, appends RETURN_MARKED event.
   - whatsapp_alert: generates prefilled wa.me URL for distributor.
   - quick_restock: 2-tap inline restock appending STOCK_IN_MANUAL event.
"""

from datetime import datetime, date
import urllib.parse
from typing import List, Optional, Literal, Dict, Any
import aiosqlite
from pydantic import BaseModel, Field

from apps.api.app.core.config import settings
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.mocks.voice_ocr_stubs import StoreMode, StockUnit
from apps.api.app.services.catalog_service import _resolve_tenant_id, _tenant_where_clause, DEFAULT_SHOP_ID
from apps.api.app.services.ledger_service import LedgerService


# --- CONTRACT SCHEMAS ---

class RadarQueryRequest(BaseModel):
    mode: Optional[str] = "all"
    window_days: int = 30


class RadarAlertItem(BaseModel):
    sku_id: str
    sku_name: str
    mode: StoreMode
    alert_type: Literal["expiry", "low_stock"]
    batch_no: Optional[str] = None
    expiry_date: Optional[str] = None
    days_left: Optional[int] = None
    stock_base_qty: float
    reorder_level: float
    velocity_score: int
    margin_pct: float
    distributor_name: Optional[str] = None
    quick_restock_qty: float
    quick_restock_unit: StockUnit


class RadarAlertsResponse(BaseModel):
    reference_date: str
    mode: str
    expiry_alerts: List[RadarAlertItem] = Field(default_factory=list)
    low_stock_alerts: List[RadarAlertItem] = Field(default_factory=list)


class RadarActionRequest(BaseModel):
    action: Literal["mark_return", "whatsapp_alert", "quick_restock"]
    sku_id: str
    batch_no: Optional[str] = None
    qty: Optional[float] = None
    unit: Optional[StockUnit] = None


class RadarActionResponse(BaseModel):
    status: str
    ledger_seq_id: Optional[int] = None
    event_hash: Optional[str] = None
    whatsapp_url: Optional[str] = None
    updated_stock_base_qty: Optional[float] = None


def parse_expiry_date(expiry_str: str) -> Optional[date]:
    """Parses ISO YYYY-MM-DD or MM/YY format to a date object."""
    if not expiry_str:
        return None
    try:
        if "/" in expiry_str:
            parts = expiry_str.split("/")
            if len(parts) == 2:
                mm, yy = parts
                full_yy = f"20{yy}" if len(yy) == 2 else yy
                return date(int(full_yy), int(mm), 28)
        return datetime.strptime(expiry_str.strip(), "%Y-%m-%d").date()
    except Exception:
        return None


class RadarService:
    def __init__(self, db: Any):
        self.db = db
        self.ledger_service = LedgerService(db)
        self.ref_date_str = settings.DEMO_REFERENCE_DATE or "2026-11-23"
        self.ref_date = datetime.strptime(self.ref_date_str, "%Y-%m-%d").date()

    async def get_alerts(
        self,
        mode: Optional[str] = "all",
        window_days: int = 30,
        store_id: Optional[str] = None,
        shop_id: str = DEFAULT_SHOP_ID,
    ) -> RadarAlertsResponse:
        """
        Retrieves expiry alerts and low-stock alerts relative to DEMO_REFERENCE_DATE (2026-11-23).
        Filters strictly by mode: all | kirana | medical | electrical, and tenant shop_id/store_id.
        """
        mode_filter = (mode or "all").lower()
        tenant_id = _resolve_tenant_id(shop_id=shop_id, store_id=store_id)
        tenant_sql, tenant_params = _tenant_where_clause(tenant_id, alias="s")

        # 1. EXPIRY ALERTS
        batch_query = f"""
            SELECT 
                b.id AS batch_id, b.sku_id, b.batch_no, b.expiry_date, b.qty_base,
                b.distributor_name, b.returned_flag,
                s.name AS sku_name, s.mode, s.base_unit, s.pack_unit, s.pack_size,
                s.reorder_level, s.velocity_score, s.mrp_paise, s.cost_paise, s.stock_base_qty
            FROM sku_batches b
            JOIN skus s ON b.sku_id = s.id AND b.shop_id = s.shop_id
            WHERE {tenant_sql} AND b.returned_flag = 0 AND b.qty_base > 0
        """
        params: List[Any] = list(tenant_params)
        if mode_filter != "all":
            batch_query += " AND LOWER(s.mode) = ?"
            params.append(mode_filter)

        cur = await self.db.execute(batch_query, params)
        batch_rows = await cur.fetchall()

        expiry_alerts: List[RadarAlertItem] = []
        for r in batch_rows:
            exp_d = parse_expiry_date(r["expiry_date"])
            if not exp_d:
                continue

            days_left = (exp_d - self.ref_date).days
            if 0 <= days_left <= window_days:
                mrp = int(r["mrp_paise"] or 0)
                cost = int(r["cost_paise"] or 0)
                margin = round(((mrp - cost) / mrp) * 100, 1) if mrp > 0 else 0.0

                expiry_alerts.append(
                    RadarAlertItem(
                        sku_id=r["sku_id"],
                        sku_name=r["sku_name"],
                        mode=r["mode"],
                        alert_type="expiry",
                        batch_no=r["batch_no"],
                        expiry_date=r["expiry_date"],
                        days_left=days_left,
                        stock_base_qty=float(r["qty_base"]),
                        reorder_level=float(r["reorder_level"]),
                        velocity_score=int(r["velocity_score"]),
                        margin_pct=margin,
                        distributor_name=r["distributor_name"] or "Distributor",
                        quick_restock_qty=float(r["qty_base"]),
                        quick_restock_unit=r["base_unit"],
                    )
                )

        # Sort expiry alerts by days_left ascending (e.g. 18d before 26d)
        expiry_alerts.sort(key=lambda x: x.days_left if x.days_left is not None else 999)

        # 2. LOW STOCK ALERTS
        # Low stock SKUs: stock_base_qty <= reorder_level
        sku_query = f"""
            SELECT 
                s.id AS sku_id, s.name AS sku_name, s.mode, s.base_unit, s.pack_unit, s.pack_size,
                s.reorder_level, s.velocity_score, s.mrp_paise, s.cost_paise, s.stock_base_qty,
                (
                    SELECT b.distributor_name
                    FROM sku_batches b
                    WHERE b.sku_id = s.id
                      AND b.shop_id = s.shop_id
                      AND b.distributor_name IS NOT NULL
                      AND TRIM(b.distributor_name) != ''
                    ORDER BY b.id DESC
                    LIMIT 1
                ) AS last_distributor_name
            FROM skus s
            WHERE {tenant_sql} AND s.stock_base_qty <= s.reorder_level
        """
        sku_params: List[Any] = list(tenant_params)
        if mode_filter != "all":
            sku_query += " AND LOWER(s.mode) = ?"
            sku_params.append(mode_filter)

        sku_query += " ORDER BY s.velocity_score DESC, s.name ASC"

        s_cur = await self.db.execute(sku_query, sku_params)
        sku_rows = await s_cur.fetchall()

        low_stock_alerts: List[RadarAlertItem] = []
        for s in sku_rows:
            mrp = int(s["mrp_paise"] or 0)
            cost = int(s["cost_paise"] or 0)
            margin = round(((mrp - cost) / mrp) * 100, 1) if mrp > 0 else 0.0

            distributor = (s["last_distributor_name"] or "").strip() or "Unknown Distributor"

            pack_size = float(s["pack_size"] or 1.0)
            reorder_lvl = float(s["reorder_level"] or 0.0)
            stock_qty = float(s["stock_base_qty"] or 0.0)

            # Determine sensible quick restock qty & unit
            if pack_size > 1.0:
                quick_qty = round(max(pack_size, (reorder_lvl - stock_qty)))
                quick_unit = s["base_unit"]
            else:
                quick_qty = round(max(5.0, reorder_lvl * 2))
                quick_unit = s["base_unit"]

            low_stock_alerts.append(
                RadarAlertItem(
                    sku_id=s["sku_id"],
                    sku_name=s["sku_name"],
                    mode=s["mode"],
                    alert_type="low_stock",
                    batch_no=None,
                    expiry_date=None,
                    days_left=None,
                    stock_base_qty=stock_qty,
                    reorder_level=reorder_lvl,
                    velocity_score=int(s["velocity_score"]),
                    margin_pct=margin,
                    distributor_name=distributor,
                    quick_restock_qty=quick_qty,
                    quick_restock_unit=quick_unit,
                )
            )

        return RadarAlertsResponse(
            reference_date=self.ref_date_str,
            mode=mode_filter,
            expiry_alerts=expiry_alerts,
            low_stock_alerts=low_stock_alerts,
        )

    async def execute_action(
        self,
        req: RadarActionRequest,
        store_id: Optional[str] = None,
        shop_id: str = DEFAULT_SHOP_ID,
    ) -> RadarActionResponse:
        """
        Executes Radar actions:
        - mark_return: marks batch returned, appends RETURN_MARKED event to ledger.
        - whatsapp_alert: generates prefilled wa.me URL for the distributor.
        - quick_restock: 2-tap inline restock updating stock and appending STOCK_IN_MANUAL event.
        """
        tenant_id = _resolve_tenant_id(shop_id=shop_id, store_id=store_id)
        tenant_sql, tenant_params = _tenant_where_clause(tenant_id)

        if req.action == "mark_return":
            if not req.batch_no:
                raise VyaparAppException(
                    code="BATCH_REQUIRED",
                    status_code=422,
                    message="batch_no is required for mark_return action",
                )

            seq_id, event_hash, new_stock = await self.ledger_service.mark_return_batch(
                sku_id=req.sku_id,
                batch_no=req.batch_no,
                qty=req.qty,
                unit=req.unit,
                store_id=tenant_id,
                shop_id=tenant_id,
            )
            return RadarActionResponse(
                status="return_marked",
                ledger_seq_id=seq_id,
                event_hash=event_hash,
                whatsapp_url=None,
                updated_stock_base_qty=new_stock,
            )

        elif req.action == "whatsapp_alert":
            # Lookup SKU and batch to form WhatsApp text scoped by tenant
            cur = await self.db.execute(
                f"SELECT name, shop_id, stock_base_qty FROM skus WHERE id = ? AND {tenant_sql}",
                [req.sku_id, *tenant_params],
            )
            sku_row = await cur.fetchone()
            if not sku_row:
                raise VyaparAppException(
                    code="SKU_NOT_FOUND",
                    status_code=404,
                    message=f"SKU '{req.sku_id}' was not found in store '{tenant_id}'",
                )
            sku_name = sku_row["name"]
            sku_shop_id = sku_row["shop_id"] if "shop_id" in sku_row.keys() else tenant_id

            b_cur = await self.db.execute(
                "SELECT expiry_date, distributor_name FROM sku_batches WHERE sku_id = ? AND batch_no = ? AND shop_id = ?",
                (req.sku_id, req.batch_no or "", sku_shop_id),
            )
            batch_row = await b_cur.fetchone()
            distributor = batch_row["distributor_name"] if batch_row else "Distributor"
            exp_date = batch_row["expiry_date"] if batch_row else "Dec 2026"

            msg = (
                f"Namaste {distributor}, Batch {req.batch_no or 'N/A'} of {sku_name} "
                f"expires on {exp_date}. Under VyaparVoice FEFO policy, please process credit note or replacement."
            )
            encoded_text = urllib.parse.quote(msg)
            wa_url = f"https://wa.me/919829012345?text={encoded_text}"

            curr_stock = float(sku_row["stock_base_qty"])

            return RadarActionResponse(
                status="whatsapp_alert_generated",
                ledger_seq_id=None,
                event_hash=None,
                whatsapp_url=wa_url,
                updated_stock_base_qty=curr_stock,
            )

        elif req.action == "quick_restock":
            restock_qty = float(req.qty) if req.qty is not None else 10.0
            seq_id, event_hash, new_stock = await self.ledger_service.quick_restock_sku(
                sku_id=req.sku_id,
                qty=restock_qty,
                unit=req.unit,
                batch_no=req.batch_no,
                store_id=tenant_id,
                shop_id=tenant_id,
            )
            return RadarActionResponse(
                status="restocked",
                ledger_seq_id=seq_id,
                event_hash=event_hash,
                whatsapp_url=None,
                updated_stock_base_qty=new_stock,
            )

        raise VyaparAppException(
            code="UNKNOWN_ACTION",
            status_code=400,
            message=f"Unknown radar action: {req.action}",
        )
