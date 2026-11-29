from typing import Optional
import aiosqlite
from fastapi import APIRouter, Depends, Query
from apps.api.app.core.database import get_db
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
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    E5: GET /api/v1/catalog/skus
    Fetch catalog SKUs filtered by trade mode and search string.
    Includes active batches with FEFO expiry and stock information.
    """
    service = CatalogService(db)
    return await service.get_skus(mode=mode, search=search)
