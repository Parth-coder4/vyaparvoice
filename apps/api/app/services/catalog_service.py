import json
from typing import List, Optional, Dict, Any
import aiosqlite
from pydantic import BaseModel, Field
from apps.api.app.core.config import settings

DEFAULT_SHOP_ID = "demo-shop"


def _tenant_where_clause(tenant_id: str, alias: str = "") -> tuple[str, List[Any]]:
    """Build a portable SQLite/PostgreSQL tenant filter for dual (shop_id, store_id) tables.

    - For 'demo-shop': matches ONLY rows where shop_id='demo-shop' AND store_id='demo-shop'.
    - For any other tenant T (including Supabase shop UUIDs and legacy 'STORE-001'/'STORE-002'):
      matches rows where shop_id=T OR legacy rows inserted with only store_id=T (default shop_id='demo-shop').
    """
    prefix = f"{alias}." if alias else ""
    if tenant_id == DEFAULT_SHOP_ID:
        return f"({prefix}shop_id = ? AND {prefix}store_id = ?)", [DEFAULT_SHOP_ID, DEFAULT_SHOP_ID]
    return f"({prefix}shop_id = ? OR ({prefix}shop_id = ? AND {prefix}store_id = ?))", [
        tenant_id,
        DEFAULT_SHOP_ID,
        tenant_id,
    ]


def _resolve_tenant_id(shop_id: str = DEFAULT_SHOP_ID, store_id: Optional[str] = None) -> str:
    if store_id and shop_id == DEFAULT_SHOP_ID:
        return store_id
    return shop_id or store_id or DEFAULT_SHOP_ID

# --- Pydantic Models matching CONTRACTS v1.0 ---

class SkuBatch(BaseModel):
    batch_id: str
    batch_no: str
    expiry_date: Optional[str] = None
    qty_base: float
    mrp_paise: int
    distributor_name: Optional[str] = None
    returned_flag: bool = False
    returned_qty: float = 0.0


class SkuItem(BaseModel):
    """
    Catalog SKU item.

    Pricing semantics: ``mrp_paise`` is the integer paise price for
    ``price_basis_qty`` base units (default ``1``; e.g. ``29600`` paise per
    ``1000`` g for loose sugar). Line total for ``qty_base`` base units is
    ``round_half_up(qty_base * mrp_paise / price_basis_qty)``.
    """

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
    price_basis_qty: int = Field(
        default=1,
        ge=1,
        description="Number of base units that mrp_paise applies to (e.g. 1000 for 1000g/1kg loose sugar).",
    )
    cost_paise: int
    gst_rate_bps: int = 0
    warranty_months: int = 0
    barcode: Optional[str] = None
    reorder_level: float = 0.0
    velocity_score: int = 0
    stock_base_qty: float = 0.0
    strength: Optional[str] = None
    dosage_form: Optional[str] = None
    is_perishable: bool = False
    shop_id: Optional[str] = None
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
    """
    Service for reading store-scoped catalog SKUs and batches.

    Pricing semantics: ``skus.mrp_paise`` represents the price in paise for
    ``skus.price_basis_qty`` base units (default 1).
    """

    def __init__(self, db: Any):
        self.db = db

    async def get_skus(
        self,
        mode: Optional[str] = None,
        search: Optional[str] = None,
        store_id: Optional[str] = None,
        shop_id: str = DEFAULT_SHOP_ID,
    ) -> CatalogListResponse:
        """
        Query SKUs from database with mode filtering, search text, and strict shop_id/store_id scoping.
        Returns CatalogListResponse populated with batches (including price_basis_qty, strength,
        dosage_form, is_perishable, and nullable expiry_date sorted after dated batches).
        """
        query = """
            SELECT 
                s.id, s.shop_id, s.mode, s.name, s.hinglish_aliases_json, s.salt_name,
                s.schedule_class, s.base_unit, s.pack_unit, s.pack_size,
                s.mrp_paise, s.price_basis_qty, s.cost_paise, s.gst_rate_bps, s.warranty_months,
                s.barcode, s.reorder_level, s.velocity_score, s.stock_base_qty,
                s.strength, s.dosage_form, s.is_perishable
            FROM skus s
            WHERE 1=1
        """
        params: List[Any] = []

        tenant_id = _resolve_tenant_id(shop_id=shop_id, store_id=store_id)
        tenant_sql, tenant_params = _tenant_where_clause(tenant_id, alias="s")
        query += f" AND {tenant_sql}"
        params.extend(tenant_params)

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
        sku_shop_by_id = {row["id"]: (row["shop_id"] if "shop_id" in row.keys() else DEFAULT_SHOP_ID) for row in rows}
        allowed_batch_shops = sorted(set(sku_shop_by_id.values()) | {tenant_id})
        # Query batches for all found SKUs, scoped by shop_id to prevent cross-tenant batch leaks
        placeholders = ",".join("?" * len(sku_ids))
        shop_placeholders = ",".join("?" * len(allowed_batch_shops))
        batch_query = f"""
            SELECT id, shop_id, sku_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag, returned_qty
            FROM sku_batches
            WHERE sku_id IN ({placeholders}) AND shop_id IN ({shop_placeholders})
            ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END ASC, expiry_date ASC
        """
        batch_cursor = await self.db.execute(batch_query, [*sku_ids, *allowed_batch_shops])
        batch_rows = await batch_cursor.fetchall()

        batches_by_sku: Dict[str, List[SkuBatch]] = {sid: [] for sid in sku_ids}
        for b in batch_rows:
            b_shop = b["shop_id"] if "shop_id" in b.keys() else DEFAULT_SHOP_ID
            if b_shop != sku_shop_by_id.get(b["sku_id"]):
                continue
            batches_by_sku[b["sku_id"]].append(
                SkuBatch(
                    batch_id=b["id"],
                    batch_no=b["batch_no"],
                    expiry_date=b["expiry_date"],
                    qty_base=float(b["qty_base"]),
                    mrp_paise=int(b["mrp_paise"]),
                    distributor_name=b["distributor_name"],
                    returned_flag=bool(b["returned_flag"]),
                    returned_qty=float(b["returned_qty"] or 0.0),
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
                    price_basis_qty=int(r["price_basis_qty"] or 1),
                    cost_paise=int(r["cost_paise"]),
                    gst_rate_bps=int(r["gst_rate_bps"]),
                    warranty_months=int(r["warranty_months"]),
                    barcode=r["barcode"],
                    reorder_level=float(r["reorder_level"]),
                    velocity_score=int(r["velocity_score"]),
                    stock_base_qty=float(r["stock_base_qty"]),
                    strength=r["strength"],
                    dosage_form=r["dosage_form"],
                    is_perishable=bool(r["is_perishable"]),
                    shop_id=r["shop_id"] if "shop_id" in r.keys() else tenant_id,
                    batches=batches_by_sku.get(r["id"], []),
                )
            )

        return CatalogListResponse(
            mode=mode or "all",
            reference_date=settings.DEMO_REFERENCE_DATE,
            items=items,
        )
