from typing import Optional
from fastapi import APIRouter, Depends, Query
from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.services.catalog_service import (
    CatalogService,
    CatalogListResponse,
    CatalogQueryRequest,
    SkuItem,
    SkuBatch,
    KhataCustomer,
)

router = APIRouter(prefix="/api/v1/catalog", tags=["catalog"])


@router.get("/skus", response_model=CatalogListResponse)
async def get_catalog_skus(
    mode: Optional[str] = Query(None, description="Trade mode: kirana, medical, electrical, or all"),
    search: Optional[str] = Query(None, description="Fuzzy or substring search query"),
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
):
    """
    E5: GET /api/v1/catalog/skus
    Fetch shop-scoped catalog SKUs filtered by trade mode and search string.
    Includes active batches with FEFO expiry and stock information.
    """
    service = CatalogService(db)
    return await service.get_skus(
        mode=mode,
        search=search,
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )


@router.post("/skus/enrich-aliases")
async def enrich_catalog_hindi_aliases(
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
):
    """Automatically generate & save missing Hindi (Devanagari) and Hinglish aliases."""
    from apps.api.app.services.alias_service import enrich_missing_sku_aliases_on_conn

    return await enrich_missing_sku_aliases_on_conn(
        db,
        store_id=current_shop.id,
        shop_id=current_shop.id,
        use_gemini=True,
    )
