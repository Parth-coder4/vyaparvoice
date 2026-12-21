"""
VyaparVoice v2.0 - Inventory Radar and Expiry FEFO Router.
Contract Version: v1.0 (Endpoints E11, E12).
"""

from typing import Optional
from fastapi import APIRouter, Depends, Query

from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.services.radar_service import (
    RadarService,
    RadarAlertsResponse,
    RadarActionRequest,
    RadarActionResponse,
)

router = APIRouter(prefix="/api/v1/radar", tags=["radar"])


@router.get(
    "/alerts",
    response_model=RadarAlertsResponse,
    summary="E11: Query FEFO expiry and low-stock alerts anchored to DEMO_REFERENCE_DATE",
)
async def get_radar_alerts(
    mode: Optional[str] = Query("all", description="Trade mode: all, kirana, medical, electrical"),
    window_days: int = Query(30, description="Expiry window in days"),
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> RadarAlertsResponse:
    """
    Contract E11: GET /api/v1/radar/alerts
    Calculates days left strictly against DEMO_REFERENCE_DATE (2026-11-23).
    Returns expiry alerts (Azithral 500 AZ-42 in 18d, Amoxicillin 250 DT AMX-11 in 26d)
    and low-stock alerts with velocity and margin % metrics.
    """
    service = RadarService(db)
    return await service.get_alerts(
        mode=mode,
        window_days=window_days,
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )


@router.post(
    "/action",
    response_model=RadarActionResponse,
    summary="E12: Execute Radar action (mark_return, whatsapp_alert, quick_restock)",
)
async def execute_radar_action(
    req: RadarActionRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> RadarActionResponse:
    """
    Contract E12: POST /api/v1/radar/action
    Handles:
    - mark_return: sets returned_flag=1 on batch, appends RETURN_MARKED event to ledger.
    - whatsapp_alert: generates prefilled wa.me URL for the distributor.
    - quick_restock: executes 2-tap inline restock and appends STOCK_IN_MANUAL event.
    """
    service = RadarService(db)
    return await service.execute_action(
        req,
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )
