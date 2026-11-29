import json
from typing import List, Optional, Dict, Any
import aiosqlite
from pydantic import BaseModel, Field
from apps.api.app.core.config import settings

# --- Pydantic Models matching CONTRACTS v1.0 ---

class SkuBatch(BaseModel):
    batch_id: str
    batch_no: str
    expiry_date: str
    qty_base: float
    mrp_paise: int
    distributor_name: Optional[str] = None
    returned_flag: bool = False


class SkuItem(BaseModel):
    sku_id: str
    mode: str
    name: str
    hinglish_aliases: List[str] = Field(default_factory=list)
    salt_name: Optional[str] = None
    schedule_class: str = "NONE"
    base_unit: str
    pack_unit: str
    pack_size: float = 1.0
    mrp_paise: int
    cost_paise: int
    gst_rate_bps: int = 0
    warranty_months: int = 0
    barcode: Optional[str] = None
    reorder_level: float = 0.0
    velocity_score: int = 0
    stock_base_qty: float = 0.0
    batches: List[SkuBatch] = Field(default_factory=list)


class CatalogQueryRequest(BaseModel):
    mode: Optional[str] = None
    search: Optional[str] = None


class CatalogListResponse(BaseModel):
    mode: str
    reference_date: str
    items: List[SkuItem]


class KhataCustomer(BaseModel):
    customer_id: str
    name: str
    phone: Optional[str] = None
    balance_paise: int = 0
    last_tx_at: Optional[str] = None
    whatsapp_reminder_text: Optional[str] = None


class CatalogService:
    def __init__(self, db: aiosqlite.Connection):
        self.db = db

    async def get_skus(
        self,
        mode: Optional[str] = None,
        search: Optional[str] = None,
        store_id: Optional[str] = None,
    ) -> CatalogListResponse:
        """
        Query SKUs from database with mode filtering and search text.
        Returns CatalogListResponse populated with batches.
        """
        query = """
            SELECT 
                s.id, s.mode, s.name, s.hinglish_aliases_json, s.salt_name,
                s.schedule_class, s.base_unit, s.pack_unit, s.pack_size,
                s.mrp_paise, s.cost_paise, s.gst_rate_bps, s.warranty_months,
                s.barcode, s.reorder_level, s.velocity_score, s.stock_base_qty
            FROM skus s
            WHERE 1=1
        """
        params: List[Any] = []

        if store_id:
            query += " AND s.store_id = ?"
            params.append(store_id)

        if mode and mode.lower() != "all":
            query += " AND s.mode = ?"
            params.append(mode.lower())

        if search:
            search_pattern = f"%{search.strip().lower()}%"
            query += """ AND (
                LOWER(s.name) LIKE ? 
                OR LOWER(COALESCE(s.salt_name, '')) LIKE ? 
                OR LOWER(COALESCE(s.barcode, '')) LIKE ?
                OR LOWER(s.hinglish_aliases_json) LIKE ?
            )"""
            params.extend([search_pattern, search_pattern, search_pattern, search_pattern])

        query += " ORDER BY s.velocity_score DESC, s.name ASC"

        cursor = await self.db.execute(query, params)
        rows = await cursor.fetchall()

        if not rows:
            return CatalogListResponse(
                mode=mode or "all",
                reference_date=settings.DEMO_REFERENCE_DATE,
                items=[],
            )

        sku_ids = [row["id"] for row in rows]
        # Query batches for all found SKUs
        placeholders = ",".join("?" * len(sku_ids))
        batch_query = f"""
            SELECT id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag
            FROM sku_batches
            WHERE sku_id IN ({placeholders})
            ORDER BY expiry_date ASC
        """
        batch_cursor = await self.db.execute(batch_query, sku_ids)
        batch_rows = await batch_cursor.fetchall()

        batches_by_sku: Dict[str, List[SkuBatch]] = {sid: [] for sid in sku_ids}
        for b in batch_rows:
            batches_by_sku[b["sku_id"]].append(
                SkuBatch(
                    batch_id=b["id"],
                    batch_no=b["batch_no"],
                    expiry_date=b["expiry_date"],
                    qty_base=float(b["qty_base"]),
                    mrp_paise=int(b["mrp_paise"]),
                    distributor_name=b["distributor_name"],
                    returned_flag=bool(b["returned_flag"]),
                )
            )

        items: List[SkuItem] = []
        for r in rows:
            aliases_raw = r["hinglish_aliases_json"]
            try:
                aliases = json.loads(aliases_raw) if aliases_raw else []
            except Exception:
                aliases = []

            items.append(
                SkuItem(
                    sku_id=r["id"],
                    mode=r["mode"],
                    name=r["name"],
                    hinglish_aliases=aliases,
                    salt_name=r["salt_name"],
                    schedule_class=r["schedule_class"] or "NONE",
                    base_unit=r["base_unit"],
                    pack_unit=r["pack_unit"],
                    pack_size=float(r["pack_size"]),
                    mrp_paise=int(r["mrp_paise"]),
                    cost_paise=int(r["cost_paise"]),
                    gst_rate_bps=int(r["gst_rate_bps"]),
                    warranty_months=int(r["warranty_months"]),
                    barcode=r["barcode"],
                    reorder_level=float(r["reorder_level"]),
                    velocity_score=int(r["velocity_score"]),
                    stock_base_qty=float(r["stock_base_qty"]),
                    batches=batches_by_sku.get(r["id"], []),
                )
            )

        return CatalogListResponse(
            mode=mode or "all",
            reference_date=settings.DEMO_REFERENCE_DATE,
            items=items,
        )
