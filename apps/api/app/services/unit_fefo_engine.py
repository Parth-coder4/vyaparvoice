"""
VyaparVoice v2.0 - Deterministic Unit Normalization, FEFO Engine, and Pricing Engine.
Contract Version: v1.0 (FEAT-1, C2, C4, R2).

Features:
1. Zero LLM Arithmetic (C2):
   All calculations execute in deterministic integer paise and base units.
2. Bulk-to-loose normalization:
   - strip -> loose tablets (e.g. Augmentin 625 Duo: 4 of 10 tabs).
   - coil -> loose meters (e.g. Finolex 2.5mm FR Wire: 15m cut from 90m coil).
   - peti -> packets/base units (e.g. Parle-G 80g: 8 peti x 24 = 192 packets).
   - kg -> grams (e.g. Chini: 0.25 kg paav = 250 g).
3. FEFO Batch Selection:
   First-Expiry First-Out deterministic batch picking for perishable goods and medicines.
4. OOS Salt Substitute:
   Deterministic, safe salt substitution matching salt + strength + dosage form.
5. 2PC Clarification:
   Confidence < 0.85 returns VoiceClarification without mutating cart.
6. Dual-Track GST Split:
   - gst_pakka: deterministic tax-inclusive integer paise GST extraction using round_half_up.
   - estimate: gst_paise = 0, subtotal_paise = total_paise.
"""

import calendar
import re
from decimal import Decimal
from typing import List, Optional, Dict, Any, Tuple, Literal, Union

from apps.api.app.core.money import round_half_up
from apps.api.app.mocks.voice_ocr_stubs import (
    StockUnit,
    ScheduleClass,
    VoiceLineDelta,
    VoiceClarification,
    SaltSubstituteOption,
)
from apps.api.app.services.catalog_service import SkuItem, SkuBatch


# Schedule class restriction levels: lower is less restricted
_SCHEDULE_RESTRICTION_LEVEL: Dict[str, int] = {
    "NONE": 0,
    "OTC": 0,
    "H": 1,
    "H1": 2,
    "X": 3,
}


def parse_expiry(expiry: Optional[str]) -> Tuple[int, int, int]:
    """
    Parses expiry date string to a (year, month, day) tuple.
    Supports:
      - None / empty: (9999, 12, 31) (treat as far future)
      - 'YYYY-MM-DD'
      - 'MM/YY' (parsed as the last day of the month, e.g. '08/27' -> 2027-08-31)
      - 'MM/YYYY' (parsed as last day of month)
    """
    if not expiry or not str(expiry).strip():
        return (9999, 12, 31)

    exp_str = str(expiry).strip()

    # Case 1: ISO date 'YYYY-MM-DD'
    if re.match(r"^\d{4}-\d{2}-\d{2}$", exp_str):
        parts = exp_str.split("-")
        return (int(parts[0]), int(parts[1]), int(parts[2]))

    # Case 2: 'MM/YY' or 'MM/YYYY'
    if "/" in exp_str:
        parts = exp_str.split("/")
        if len(parts) == 2:
            mm = int(parts[0])
            yy = int(parts[1])
            year = 2000 + yy if yy < 100 else yy
            month = max(1, min(12, mm))
            last_day = calendar.monthrange(year, month)[1]
            return (year, month, last_day)

    # Fallback: treat unknown as far future
    return (9999, 12, 31)


def expiry_tuple_to_str(t: Tuple[int, int, int]) -> str:
    """Formats (year, month, day) to 'YYYY-MM-DD'."""
    return f"{t[0]:04d}-{t[1]:02d}-{t[2]:02d}"


def convert_to_base_units(
    qty: float,
    unit: str,
    base_unit: str,
    pack_unit: Optional[str] = None,
    pack_size: float = 1.0,
) -> float:
    """
    Deterministically converts input quantity and unit to base units.
    - peti, strip, coil (or pack_unit): qty * pack_size
    - kg to g: qty * 1000.0
    - g to kg: qty / 1000.0
    - L to ml: qty * 1000.0
    - ml to L: qty / 1000.0
    - tab, goli, m, meter, metre, or unit == base_unit: qty
    """
    u = (unit or "").strip().lower()
    bu = (base_unit or "").strip().lower()
    pu = (pack_unit or "").strip().lower() if pack_unit else ""
    size = max(1.0, float(pack_size))
    qty_f = float(qty)

    if u == bu and bu != "":
        return qty_f
    if u in ["peti", "strip", "coil"] or (pu and u == pu):
        return qty_f * size
    if u == "kg" and bu == "g":
        return qty_f * 1000.0
    if u == "g" and bu == "kg":
        return qty_f / 1000.0
    if u == "l" and bu == "ml":
        return qty_f * 1000.0
    if u == "ml" and bu == "l":
        return qty_f / 1000.0
    return qty_f


def compute_line_pricing(
    qty_base: float,
    mrp_paise: int,
    price_basis_qty: int = 1,
) -> Tuple[int, int]:
    """
    Computes (unit_price_paise, line_total_paise) deterministically.
    mrp_paise applies to price_basis_qty base units (e.g. 29600 paise / 1000 g loose sugar).
    line_total = round_half_up(qty_base * mrp_paise / price_basis_qty).
    unit_price_paise = round_half_up(mrp_paise / price_basis_qty).
    """
    basis = max(1, int(price_basis_qty))
    unit_price_paise = round_half_up(Decimal(mrp_paise) / Decimal(basis))
    line_total_paise = round_half_up(
        (Decimal(str(qty_base)) * Decimal(mrp_paise)) / Decimal(basis)
    )
    return unit_price_paise, line_total_paise


def normalize_bulk_to_loose(
    sku: SkuItem,
    qty_input: float,
    unit_input: StockUnit,
) -> Dict[str, Any]:
    """
    Deterministically normalizes bulk pack units to loose base units and calculates:
    - qty_base (float)
    - base_unit (StockUnit)
    - unit_price_paise (int)
    - line_total_paise (int)
    - remaining_base_qty (float)

    Prices come ONLY from the sku fields with price_basis_qty (default 1).
    No hardcoded SKU IDs.
    """
    unit = str(unit_input).lower()
    base_unit = sku.base_unit
    pack_unit = sku.pack_unit
    pack_size = max(1.0, float(sku.pack_size))
    price_basis = max(1, int(getattr(sku, "price_basis_qty", 1)))
    qty_input = float(qty_input)

    # 1. Base unit quantity
    qty_base = convert_to_base_units(
        qty=qty_input,
        unit=unit,
        base_unit=base_unit,
        pack_unit=pack_unit,
        pack_size=pack_size,
    )

    # 2. Line total & unit price
    # Line total applies to qty_base base units
    line_total_paise = round_half_up(
        (Decimal(str(qty_base)) * Decimal(sku.mrp_paise)) / Decimal(price_basis)
    )

    # Unit price reflects the price of 1 input unit
    if unit in ["peti", "strip", "coil"] or (pack_unit and unit == pack_unit.lower()):
        # Price for 1 pack unit (pack_size base units)
        unit_price_paise = round_half_up(
            (Decimal(str(pack_size)) * Decimal(sku.mrp_paise)) / Decimal(price_basis)
        )
    elif unit == "kg" and base_unit == "g":
        # Price for 1 kg (1000 grams)
        unit_price_paise = round_half_up(
            (Decimal(1000) * Decimal(sku.mrp_paise)) / Decimal(price_basis)
        )
    elif unit == "l" and base_unit == "ml":
        # Price for 1 L (1000 ml)
        unit_price_paise = round_half_up(
            (Decimal(1000) * Decimal(sku.mrp_paise)) / Decimal(price_basis)
        )
    else:
        # Price for 1 base unit
        unit_price_paise = round_half_up(Decimal(sku.mrp_paise) / Decimal(price_basis))

    # 3. Real remaining stock: stock_base_qty - qty_base
    remaining_base_qty = max(0.0, float(sku.stock_base_qty - qty_base))

    return {
        "qty_base": qty_base,
        "base_unit": base_unit,
        "unit_price_paise": unit_price_paise,
        "line_total_paise": line_total_paise,
        "remaining_base_qty": remaining_base_qty,
    }


def _get_batch_attr(batch: Any, attr: str, default: Any = None) -> Any:
    """Helper to read attribute whether batch is a model, sqlite3.Row, or dict."""
    if hasattr(batch, "__getitem__"):
        try:
            val = batch[attr]
            return val if val is not None else default
        except (KeyError, IndexError, TypeError):
            pass
    return getattr(batch, attr, default)


def allocate_fefo(
    batches: List[Any],
    qty_base_needed: float,
    today: Optional[str] = None,
) -> Tuple[List[Tuple[Any, float]], float, List[str]]:
    """
    Allocates batches strictly following First-Expiry First-Out (FEFO).

    Returns:
      (allocations, shortfall, warnings)
      - allocations: List of (batch, qty_taken)
      - shortfall: unallocated qty_base (0.0 if fulfilled)
      - warnings: e.g. batches expiring soon (<= 30 days)

    Excludes:
      - returned batches (returned_flag == True)
      - batches with qty_base <= 0
      - expired batches (parsed expiry < today)

    Sorts ascending by parsed expiry date (MM/YY -> end of month).
    """
    if not batches or qty_base_needed <= 0.0:
        return [], float(qty_base_needed), []

    today_tuple = parse_expiry(today) if today else None

    # Filter valid batches
    valid_batches = []
    for b in batches:
        returned = bool(_get_batch_attr(b, "returned_flag", False))
        qty_avail = float(_get_batch_attr(b, "qty_base", 0.0))
        if returned or qty_avail <= 0.0:
            continue

        exp_raw = _get_batch_attr(b, "expiry_date")
        exp_tuple = parse_expiry(exp_raw)

        # Skip expired batches
        if today_tuple and exp_tuple < today_tuple:
            continue

        valid_batches.append((exp_tuple, b, qty_avail))

    # Sort ascending by parsed expiry date
    valid_batches.sort(key=lambda item: item[0])

    allocations: List[Tuple[Any, float]] = []
    remaining_needed = float(qty_base_needed)
    warnings: List[str] = []

    for exp_tuple, b, qty_avail in valid_batches:
        if remaining_needed <= 0.0:
            break

        take = min(qty_avail, remaining_needed)
        allocations.append((b, take))
        remaining_needed -= take

        # Check for near-expiry (within 30 days) if today is provided
        if today_tuple:
            # Approximate day difference
            y_diff = exp_tuple[0] - today_tuple[0]
            m_diff = exp_tuple[1] - today_tuple[1]
            d_diff = exp_tuple[2] - today_tuple[2]
            approx_days = y_diff * 365 + m_diff * 30 + d_diff
            if 0 <= approx_days <= 30:
                batch_no = _get_batch_attr(b, "batch_no", "UNKNOWN")
                warnings.append(
                    f"Batch {batch_no} expires soon ({expiry_tuple_to_str(exp_tuple)})"
                )

    return allocations, max(0.0, remaining_needed), warnings


def pick_fefo_batch(batches: List[SkuBatch], qty_base_needed: float = 1.0) -> Optional[SkuBatch]:
    """
    Selects the single earliest expiring valid batch strictly following FEFO.
    Filters out returned batches and batches with 0 qty.
    Maintains compatibility with legacy callers.
    """
    if not batches:
        return None

    allocations, _, _ = allocate_fefo(batches, qty_base_needed=qty_base_needed)
    if allocations:
        return allocations[0][0]

    # Fallback to non-returned batches even if qty is 0, to extract batch_no and expiry
    valid_batches = [b for b in batches if not _get_batch_attr(b, "returned_flag", False)]
    if not valid_batches:
        valid_batches = list(batches)

    sorted_batches = sorted(
        valid_batches,
        key=lambda b: parse_expiry(_get_batch_attr(b, "expiry_date")),
    )
    return sorted_batches[0] if sorted_batches else None


def find_salt_substitute(
    requested_sku: SkuItem,
    catalog: List[SkuItem],
    today: Optional[str] = None,
) -> Optional[SaltSubstituteOption]:
    """
    Finds a safe salt substitute when a requested Medical SKU is Out of Stock:
    - Match: salt_name + strength + dosage_form.
    - Active stock: must have stock_base_qty > 0 and non-expired, non-returned batches.
    - Schedule class: substitute schedule level must be <= requested schedule level.
      (Never substitute OTC with Schedule H or H1).
    - If substitute or requested is Schedule H / H1 / X:
      requires_prescription_confirmation = True.
    - No hardcoded product names.
    """
    if requested_sku.mode != "medical":
        return None

    if requested_sku.stock_base_qty > 0.0:
        return None

    if not requested_sku.salt_name or not requested_sku.salt_name.strip():
        return None

    req_salt = requested_sku.salt_name.strip().lower()
    req_strength = (requested_sku.strength or "").strip().lower()
    req_dosage = (requested_sku.dosage_form or "").strip().lower()
    req_sched = (requested_sku.schedule_class or "NONE").upper()
    req_level = _SCHEDULE_RESTRICTION_LEVEL.get(req_sched, 0)

    req_shop_id = getattr(requested_sku, "shop_id", None)
    for item in catalog:
        if item.sku_id == requested_sku.sku_id:
            continue

        # Never substitute across different shops if shop_id is populated
        cand_shop_id = getattr(item, "shop_id", None)
        if req_shop_id and cand_shop_id and cand_shop_id != req_shop_id:
            continue

        # Match salt name
        if not item.salt_name or item.salt_name.strip().lower() != req_salt:
            continue

        # Match strength (if either specifies it)
        cand_strength = (item.strength or "").strip().lower()
        if req_strength and cand_strength and req_strength != cand_strength:
            continue

        # Match dosage form (if either specifies it)
        cand_dosage = (item.dosage_form or "").strip().lower()
        if req_dosage and cand_dosage and req_dosage != cand_dosage:
            continue

        # Check schedule restriction: substitute cannot be more restricted than requested
        cand_sched = (item.schedule_class or "NONE").upper()
        cand_level = _SCHEDULE_RESTRICTION_LEVEL.get(cand_sched, 0)
        if cand_level > req_level:
            # e.g. OTC cannot be substituted with Schedule H or H1
            continue

        # Verify active stock in batches
        if item.stock_base_qty <= 0.0:
            continue

        # Check batches for available non-expired stock
        if item.batches:
            allocs, shortfall, _ = allocate_fefo(item.batches, qty_base_needed=1.0, today=today)
            if not allocs:
                continue

        # Suitable substitute found
        pack_size = max(1.0, float(item.pack_size))
        strips_in_stock = int(item.stock_base_qty / pack_size)
        price_basis = max(1, int(getattr(item, "price_basis_qty", 1)))
        strip_mrp_paise = round_half_up(
            (Decimal(str(pack_size)) * Decimal(item.mrp_paise)) / Decimal(price_basis)
        )

        # Prescription confirmation needed if either is Schedule H, H1, or X
        requires_rx = req_level >= 1 or cand_level >= 1

        prompt_hi = (
            f"{requested_sku.name} stock mein nahi hai. Kya same salt "
            f"{item.name} ({strips_in_stock} strip stock mein) add karein?"
        )

        return SaltSubstituteOption(
            requested_sku=requested_sku.name,
            salt_name=requested_sku.salt_name,
            substitute_sku_id=item.sku_id,
            substitute_name=item.name,
            strips_in_stock=strips_in_stock,
            mrp_paise=strip_mrp_paise,
            prompt_hi=prompt_hi,
            requires_prescription_confirmation=requires_rx,
        )

    return None


def evaluate_2pc_clarification(
    confidence: float,
    prompt_hi: str,
    options: List[Dict[str, Any]],
) -> Optional[VoiceClarification]:
    """
    Enforces the 0.85 confidence floor.
    If confidence < 0.85 (e.g. 0.78 for Havells MCB), returns VoiceClarification
    and prevents any cart mutation.
    """
    CONFIDENCE_FLOOR = 0.85
    if confidence < CONFIDENCE_FLOOR:
        return VoiceClarification(
            prompt_hi=prompt_hi,
            confidence=round(confidence, 2),
            options=options,
        )
    return None


def calculate_gst_split(
    items: List[Dict[str, Any]],
    track: Literal["gst_pakka", "estimate"] = "gst_pakka",
) -> Tuple[int, int, int]:
    """
    Calculates deterministic integer paise subtotal, GST, and total.
    - estimate: gst_paise = 0, subtotal_paise = total_paise
    - gst_pakka: GST is calculated backwards from the tax-inclusive line totals:
        item_gst = round_half_up(line_total * gst_rate_bps / (10000 + gst_rate_bps))
        subtotal_paise = total_paise - gst_paise
    Guarantees: subtotal_paise + gst_paise == total_paise.
    """
    total_paise = sum(int(item.get("line_total_paise", 0)) for item in items)

    if track == "estimate":
        return total_paise, 0, total_paise

    # gst_pakka track
    total_gst_paise = 0
    for item in items:
        line_total = int(item.get("line_total_paise", 0))
        gst_rate_bps = int(item.get("gst_rate_bps", 0))
        if gst_rate_bps > 0 and line_total > 0:
            item_gst = round_half_up(
                (Decimal(line_total) * Decimal(gst_rate_bps))
                / (Decimal(10000) + Decimal(gst_rate_bps))
            )
            total_gst_paise += item_gst

    subtotal_paise = total_paise - total_gst_paise
    return subtotal_paise, total_gst_paise, total_paise
