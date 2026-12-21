"""
VyaparVoice - Deterministic Pure-Python 3-Way Indian GST Checksum & Self-Healing Audit.

Render 512MB invariant:
- Pure Python stdlib + Pydantic only (`decimal`, `typing`, `pydantic`).
- ZERO float arithmetic for money: all monetary strings/values are converted
  strictly via `Decimal` -> integer paise (`ROUND_HALF_UP`).
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, Field, field_validator


_HUNDRED = Decimal("100")
_ONE = Decimal("1")
_ZERO = Decimal("0")
_CURRENCY_CLEAN_RE = re.compile(r"[₹,\s]|rs\.?", re.IGNORECASE)

ROW_TOLERANCE_PAISE = 10
SUBTOTAL_TOLERANCE_PAISE = 25
ROUND_OFF_TOLERANCE_PAISE = 100
PER_ROW_GST_TOLERANCE_PAISE = 10


def _to_decimal(val: Union[str, int, Decimal, float, None], default: Decimal = _ZERO) -> Decimal:
    """Convert a raw numeric/string value into a Decimal without float math."""
    if val is None:
        return default
    if isinstance(val, Decimal):
        return val
    if isinstance(val, int) and not isinstance(val, bool):
        return Decimal(val)
    text = str(val).strip()
    if not text or text in {"-", "--", "N/A", "na", "null", "None"}:
        return default
    text = _CURRENCY_CLEAN_RE.sub("", text).rstrip("%").strip()
    if not text or text in {"-", "."}:
        return default
    try:
        return Decimal(text)
    except InvalidOperation:
        return default


def round_half_up(value: Union[Decimal, int, str]) -> int:
    """Deterministic ROUND_HALF_UP from Decimal/int/str to nearest integer."""
    d = value if isinstance(value, Decimal) else _to_decimal(value)
    return int(d.quantize(_ONE, rounding=ROUND_HALF_UP))


def to_paise(val: Union[str, int, Decimal, float, None]) -> int:
    """
    Convert a rupee amount (e.g. '560.95', 'Rs. 1,560.00', Decimal('5.85'))
    strictly via Decimal -> integer paise (ROUND_HALF_UP).
    """
    d = _to_decimal(val, default=_ZERO)
    return int((d * _HUNDRED).quantize(_ONE, rounding=ROUND_HALF_UP))


def _format_rs(paise: int) -> str:
    sign = "-" if paise < 0 else ""
    abs_p = abs(paise)
    return f"{sign}Rs {abs_p // 100}.{abs_p % 100:02d}"


class RawBillItem(BaseModel):
    """Single line item extracted verbatim from a distributor bill."""

    sn: Optional[Union[int, str]] = None
    row_band: Optional[str] = None
    raw_row: Optional[str] = None
    sku_name: str = ""
    qty: Decimal = Field(default=_ONE)
    unit: str = "pcs"
    pack: Optional[str] = None
    batch_no: Optional[str] = None
    expiry_date: Optional[str] = None
    hsn_code: Optional[str] = None
    mrp_paise: int = 0
    rate_paise: int = 0
    dis_pct: Decimal = Field(default=_ZERO)
    sgst_pct: Decimal = Field(default=_ZERO)
    cgst_pct: Decimal = Field(default=_ZERO)
    igst_pct: Decimal = Field(default=_ZERO)
    printed_amount_paise: int = 0
    hinglish_aliases: List[str] = Field(default_factory=list)

    @field_validator("qty", mode="before")
    @classmethod
    def _parse_qty(cls, v: Any) -> Decimal:
        return _to_decimal(v, default=_ONE)

    @field_validator("dis_pct", "sgst_pct", "cgst_pct", "igst_pct", mode="before")
    @classmethod
    def _parse_pct(cls, v: Any) -> Decimal:
        return _to_decimal(v, default=_ZERO)


class RawBillFooter(BaseModel):
    """Footer totals extracted verbatim from a distributor bill."""

    subtotal_paise: int = 0
    total_sgst_paise: int = 0
    total_cgst_paise: int = 0
    total_igst_paise: int = 0
    total_gst_paise: Optional[int] = None
    round_off_paise: Optional[int] = None
    grand_total_paise: int = 0
    gst_slabs: Optional[List[Dict[str, Any]]] = None

    def effective_total_gst_paise(self) -> int:
        if self.total_gst_paise is not None:
            return self.total_gst_paise
        return self.total_sgst_paise + self.total_cgst_paise + self.total_igst_paise


class RawBillExtraction(BaseModel):
    """Complete raw extraction payload passed to the 3-way reconciler."""

    invoice_no: str = ""
    distributor_name: str = ""
    buyer_name: Optional[str] = None
    gstin: Optional[str] = None
    invoice_date: str = ""
    due_date: Optional[str] = None
    payment_mode: Optional[str] = None
    mode: str = "kirana"
    tax_mode: Optional[Literal["exclusive", "inclusive"]] = None
    items: List[RawBillItem] = Field(default_factory=list)
    footer: RawBillFooter = Field(default_factory=RawBillFooter)
    column_schema: List[str] = Field(default_factory=list)
    has_pack_col: bool = False
    column_anchors: Optional[Dict[str, Any]] = None


class GstSlabSummary(BaseModel):
    """Per-GST-slab audit breakdown."""

    slab_pct: Decimal
    sgst_pct: Decimal
    cgst_pct: Decimal
    igst_pct: Decimal = _ZERO
    row_count: int
    taxable_paise: int
    expected_sgst_paise: int
    expected_cgst_paise: int
    expected_igst_paise: int = 0
    expected_total_gst_paise: int
    printed_gst_paise: Optional[int] = None
    passed: bool = True
    note: Optional[str] = None


class ReconciledItem(BaseModel):
    """Reconciled line item with audit status, wholesale cost, consumer MRP, and profit."""

    sn: Optional[Union[int, str]] = None
    row_band: Optional[str] = None
    raw_row: Optional[str] = None
    sku_name: str
    qty: Decimal
    unit: str = "pcs"
    pack: Optional[str] = None
    batch_no: Optional[str] = None
    expiry_date: Optional[str] = None
    hsn_code: Optional[str] = None
    mrp_paise: int = 0
    rate_paise: int = 0
    cost_paise: int = 0
    profit_paise: int = 0
    margin_pct: Decimal = _ZERO
    dis_pct: Decimal = _ZERO
    sgst_pct: Decimal = _ZERO
    cgst_pct: Decimal = _ZERO
    igst_pct: Decimal = _ZERO
    gst_rate_bps: int = 0
    printed_amount_paise: int
    expected_row_paise: int
    taxable_paise: int
    sgst_paise: int = 0
    cgst_paise: int = 0
    igst_paise: int = 0
    block_status: Literal["ok", "needs_review"] = "ok"
    mismatch_reason: Optional[str] = None
    suggested_fix_paise: Optional[int] = None
    suggested_qty: Optional[Decimal] = None
    hinglish_aliases: List[str] = Field(default_factory=list)


class ReconciliationResult(BaseModel):
    """Output of the 3-way Indian GST checksum and self-healing audit."""

    invoice_no: str
    distributor_name: str
    buyer_name: Optional[str] = None
    gstin: Optional[str] = None
    invoice_date: str
    due_date: Optional[str] = None
    payment_mode: Optional[str] = None
    mode: str
    tax_mode: Literal["exclusive", "inclusive"]
    items: List[ReconciledItem]
    gst_slabs_summary: List[GstSlabSummary]
    computed_subtotal_paise: int
    footer_subtotal_paise: int
    computed_total_gst_paise: int
    footer_total_gst_paise: int
    round_off_paise: int
    grand_total_paise: int
    wholesale_cost_total_paise: int = 0
    total_mrp_value_paise: int = 0
    expected_profit_paise: int = 0
    audit_1_passed: bool
    audit_2_passed: bool
    audit_3_passed: bool
    reconciliation_passed: bool
    self_healed: bool = False
    issues: List[str] = Field(default_factory=list)


def _detect_tax_mode(extraction: RawBillExtraction) -> Literal["exclusive", "inclusive"]:
    """Auto-detect exclusive (Marg ERP) vs inclusive tax mode."""
    if extraction.tax_mode in ("exclusive", "inclusive"):
        return extraction.tax_mode

    sum_rows = sum(item.printed_amount_paise for item in extraction.items)
    footer_gst = extraction.footer.effective_total_gst_paise()
    grand_total = extraction.footer.grand_total_paise

    if grand_total > 0 and footer_gst > 0:
        diff_inclusive = abs(sum_rows - grand_total)
        diff_exclusive = abs((sum_rows + footer_gst) - grand_total)
        if diff_inclusive <= ROUND_OFF_TOLERANCE_PAISE and diff_exclusive > ROUND_OFF_TOLERANCE_PAISE:
            return "inclusive"
    return "exclusive"


def _compute_unit_cost_paise(rate_paise: int, dis_pct: Decimal) -> int:
    """Shop owner's effective net wholesale purchase cost per billed unit after trade discount."""
    discount_factor = (_HUNDRED - dis_pct) / _HUNDRED
    return round_half_up(Decimal(rate_paise) * discount_factor)


def _compute_expected_row_paise(item: RawBillItem) -> int:
    """expected_row_paise = round_half_up(qty * rate_paise * (100 - dis_pct) / 100)."""
    discount_factor = (_HUNDRED - item.dis_pct) / _HUNDRED
    raw_paise = item.qty * Decimal(item.rate_paise) * discount_factor
    return round_half_up(raw_paise)


def _infer_implied_qty(item: RawBillItem) -> Optional[Decimal]:
    """
    Detect likely vertical column misalignment in Qty (e.g. Taxim-A read as Qty=3
    instead of Qty=10 when Amount=Rs 1000.00 and Net Rate=Rs 100.00).
    Returns a clean positive integer Decimal only when Amount / Net Rate matches
    printed_amount_paise within ROW_TOLERANCE_PAISE and differs from item.qty.
    """
    if item.rate_paise <= 0 or item.printed_amount_paise <= 0:
        return None
    discount_factor = (_HUNDRED - item.dis_pct) / _HUNDRED
    net_unit_paise = Decimal(item.rate_paise) * discount_factor
    if net_unit_paise <= _ZERO:
        return None
    ratio = Decimal(item.printed_amount_paise) / net_unit_paise
    candidate_int = round_half_up(ratio)
    if candidate_int < 1 or candidate_int > 9999:
        return None
    candidate = Decimal(candidate_int)
    if candidate == item.qty:
        return None
    recomputed = round_half_up(candidate * net_unit_paise)
    if abs(recomputed - item.printed_amount_paise) <= ROW_TOLERANCE_PAISE:
        return candidate
    return None


def _normalize_swapped_mrp_and_rate(items: List[RawBillItem]) -> tuple[List[RawBillItem], List[str]]:
    """
    Guard against OCR column swaps where the distributor's wholesale Rate is placed in
    `mrp_paise` and the consumer MRP is placed in `rate_paise`.
    On Indian GST invoices, `Qty * Rate * (1 - Dis/100) == Amount` and `MRP >= Rate`.
    Only unswaps when `rate_paise > mrp_paise > 0` AND `mrp_paise` matches `printed_amount_paise`
    while `rate_paise` does not.
    """
    normalized: List[RawBillItem] = []
    notes: List[str] = []
    for item in items:
        if item.mrp_paise > 0 and item.rate_paise > item.mrp_paise and item.printed_amount_paise > 0:
            discount_factor = (_HUNDRED - item.dis_pct) / _HUNDRED
            expected_from_rate = round_half_up(item.qty * Decimal(item.rate_paise) * discount_factor)
            expected_from_mrp = round_half_up(item.qty * Decimal(item.mrp_paise) * discount_factor)
            if (
                abs(expected_from_mrp - item.printed_amount_paise) <= ROW_TOLERANCE_PAISE
                and abs(expected_from_rate - item.printed_amount_paise) > ROW_TOLERANCE_PAISE
            ):
                fixed = item.model_copy(
                    update={"mrp_paise": item.rate_paise, "rate_paise": item.mrp_paise}
                )
                notes.append(
                    f"Corrected swapped MRP/Rate on '{item.sku_name}': "
                    f"MRP={_format_rs(fixed.mrp_paise)}, Rate={_format_rs(fixed.rate_paise)}."
                )
                normalized.append(fixed)
                continue
        normalized.append(item)
    return normalized, notes


def reconcile_bill(extraction: RawBillExtraction) -> ReconciliationResult:
    """
    Run deterministic 3-way Indian GST checksum and self-healing audit:
      Audit 1: Horizontal row check (<= 10 paise)
      Audit 2: Vertical subtotal check (<= 25 paise)
      Audit 3: GST slab & round-off check (<= 10 paise * rows per slab, <= 100 paise round-off)
    Separates consumer `mrp_paise` (checkout selling price) from shop owner's
    wholesale `rate_paise` / `cost_paise` (after `dis_pct`).
    """
    tax_mode = _detect_tax_mode(extraction)
    footer = extraction.footer
    norm_items, swap_notes = _normalize_swapped_mrp_and_rate(extraction.items)
    issues: List[str] = list(swap_notes)

    expected_rows: List[int] = [_compute_expected_row_paise(item) for item in norm_items]
    row_diffs: List[int] = [
        abs(expected - item.printed_amount_paise)
        for item, expected in zip(norm_items, expected_rows)
    ]
    audit_1_flags: List[bool] = [diff > ROW_TOLERANCE_PAISE for diff in row_diffs]
    audit_1_passed = not any(audit_1_flags)

    # Audit 2: Vertical Subtotal Check
    computed_subtotal_paise = sum(item.printed_amount_paise for item in norm_items)
    footer_subtotal_paise = footer.subtotal_paise
    subtotal_diff = abs(computed_subtotal_paise - footer_subtotal_paise)
    audit_2_passed = subtotal_diff <= SUBTOTAL_TOLERANCE_PAISE

    # Self-healing attribution: test if substituting expected_row_paise on flagged rows
    # makes Audit 2 pass.
    self_healed = False
    healed_row_indices: set[int] = set()
    if any(audit_1_flags) and not audit_2_passed:
        healed_sum = sum(
            expected_rows[i] if audit_1_flags[i] else item.printed_amount_paise
            for i, item in enumerate(norm_items)
        )
        if abs(healed_sum - footer_subtotal_paise) <= SUBTOTAL_TOLERANCE_PAISE:
            self_healed = True
            healed_row_indices = {i for i, flagged in enumerate(audit_1_flags) if flagged}
        else:
            # Also check single-row substitution in case only one row was an OCR misread
            for i, flagged in enumerate(audit_1_flags):
                if not flagged:
                    continue
                candidate_sum = (
                    computed_subtotal_paise
                    - norm_items[i].printed_amount_paise
                    + expected_rows[i]
                )
                if abs(candidate_sum - footer_subtotal_paise) <= SUBTOTAL_TOLERANCE_PAISE:
                    self_healed = True
                    healed_row_indices = {i}
                    break

    if not audit_1_passed:
        flagged_count = sum(1 for f in audit_1_flags if f)
        issues.append(f"Audit 1 failed on {flagged_count} row(s) (> {ROW_TOLERANCE_PAISE}p tolerance).")
    if not audit_2_passed:
        issues.append(
            f"Audit 2 failed: sum(rows)={_format_rs(computed_subtotal_paise)} vs "
            f"footer subtotal={_format_rs(footer_subtotal_paise)} "
            f"(diff={subtotal_diff}p > {SUBTOTAL_TOLERANCE_PAISE}p)."
        )

    # Audit 3: GST Slab & Round-Off Check
    # Group rows by total GST slab (sgst_pct + cgst_pct + igst_pct)
    slab_groups: Dict[Decimal, List[int]] = {}
    for idx, item in enumerate(norm_items):
        slab_pct = item.sgst_pct + item.cgst_pct + item.igst_pct
        slab_groups.setdefault(slab_pct, []).append(idx)

    # Pre-compute per-row taxable and GST components, and build slab summaries
    row_taxable: List[int] = [0] * len(norm_items)
    row_sgst: List[int] = [0] * len(norm_items)
    row_cgst: List[int] = [0] * len(norm_items)
    row_igst: List[int] = [0] * len(norm_items)

    for idx, item in enumerate(norm_items):
        amt = expected_rows[idx] if idx in healed_row_indices else item.printed_amount_paise
        slab_pct = item.sgst_pct + item.cgst_pct + item.igst_pct
        if tax_mode == "inclusive" and slab_pct > _ZERO:
            taxable = round_half_up(Decimal(amt) * _HUNDRED / (_HUNDRED + slab_pct))
        else:
            taxable = amt
        row_taxable[idx] = taxable
        row_sgst[idx] = round_half_up(Decimal(taxable) * item.sgst_pct / _HUNDRED)
        row_cgst[idx] = round_half_up(Decimal(taxable) * item.cgst_pct / _HUNDRED)
        row_igst[idx] = round_half_up(Decimal(taxable) * item.igst_pct / _HUNDRED)

    gst_slabs_summary: List[GstSlabSummary] = []
    computed_total_sgst_paise = 0
    computed_total_cgst_paise = 0
    computed_total_igst_paise = 0

    for slab_pct in sorted(slab_groups.keys()):
        indices = slab_groups[slab_pct]
        first_item = norm_items[indices[0]]
        slab_taxable = sum(row_taxable[i] for i in indices)

        if tax_mode == "inclusive" and slab_pct > _ZERO:
            inclusive_sum = sum(
                expected_rows[i] if i in healed_row_indices else norm_items[i].printed_amount_paise
                for i in indices
            )
            slab_taxable = round_half_up(Decimal(inclusive_sum) * _HUNDRED / (_HUNDRED + slab_pct))
            expected_total_gst = inclusive_sum - slab_taxable
            expected_sgst = round_half_up(Decimal(expected_total_gst) * first_item.sgst_pct / slab_pct)
            expected_cgst = round_half_up(Decimal(expected_total_gst) * first_item.cgst_pct / slab_pct)
            expected_igst = expected_total_gst - expected_sgst - expected_cgst
        else:
            expected_sgst = round_half_up(Decimal(slab_taxable) * first_item.sgst_pct / _HUNDRED)
            expected_cgst = round_half_up(Decimal(slab_taxable) * first_item.cgst_pct / _HUNDRED)
            expected_igst = round_half_up(Decimal(slab_taxable) * first_item.igst_pct / _HUNDRED)
            expected_total_gst = expected_sgst + expected_cgst + expected_igst

        computed_total_sgst_paise += expected_sgst
        computed_total_cgst_paise += expected_cgst
        computed_total_igst_paise += expected_igst

        gst_slabs_summary.append(
            GstSlabSummary(
                slab_pct=slab_pct,
                sgst_pct=first_item.sgst_pct,
                cgst_pct=first_item.cgst_pct,
                igst_pct=first_item.igst_pct,
                row_count=len(indices),
                taxable_paise=slab_taxable,
                expected_sgst_paise=expected_sgst,
                expected_cgst_paise=expected_cgst,
                expected_igst_paise=expected_igst,
                expected_total_gst_paise=expected_total_gst,
            )
        )

    computed_total_gst_paise = (
        computed_total_sgst_paise + computed_total_cgst_paise + computed_total_igst_paise
    )
    footer_total_gst_paise = footer.effective_total_gst_paise()

    total_rows = max(1, len(norm_items))
    gst_tolerance_paise = PER_ROW_GST_TOLERANCE_PAISE * total_rows
    gst_diff = abs(computed_total_gst_paise - footer_total_gst_paise)
    gst_sum_ok = gst_diff <= gst_tolerance_paise

    if footer.total_sgst_paise > 0:
        if abs(computed_total_sgst_paise - footer.total_sgst_paise) > gst_tolerance_paise:
            gst_sum_ok = False
    if footer.total_cgst_paise > 0:
        if abs(computed_total_cgst_paise - footer.total_cgst_paise) > gst_tolerance_paise:
            gst_sum_ok = False
    if footer.total_igst_paise > 0:
        if abs(computed_total_igst_paise - footer.total_igst_paise) > gst_tolerance_paise:
            gst_sum_ok = False

    base_subtotal = footer_subtotal_paise if footer_subtotal_paise > 0 else computed_subtotal_paise
    if tax_mode == "inclusive":
        round_off_paise = footer.grand_total_paise - base_subtotal
    else:
        round_off_paise = footer.grand_total_paise - (base_subtotal + footer_total_gst_paise)

    round_off_ok = abs(round_off_paise) <= ROUND_OFF_TOLERANCE_PAISE
    audit_3_passed = gst_sum_ok and round_off_ok

    if not gst_sum_ok:
        issues.append(
            f"Audit 3 GST mismatch: computed={_format_rs(computed_total_gst_paise)} vs "
            f"footer={_format_rs(footer_total_gst_paise)} "
            f"(diff={gst_diff}p > {gst_tolerance_paise}p)."
        )
    if not round_off_ok:
        issues.append(
            f"Audit 3 round-off out of bounds: {round_off_paise}p "
            f"(limit +/-{ROUND_OFF_TOLERANCE_PAISE}p)."
        )

    # Build ReconciledItem list with self-healing, medical safety flags,
    # and strict consumer-MRP vs shop-owner-cost separation.
    is_medical = extraction.mode.strip().lower() == "medical"
    reconciled_items: List[ReconciledItem] = []
    total_mrp_value_paise = 0
    expected_profit_paise = 0

    for idx, item in enumerate(norm_items):
        reasons: List[str] = []
        block_status: Literal["ok", "needs_review"] = "ok"
        suggested_fix_paise: Optional[int] = None
        suggested_qty: Optional[Decimal] = None

        if audit_1_flags[idx]:
            block_status = "needs_review"
            suggested_fix_paise = expected_rows[idx]
            implied_qty = _infer_implied_qty(item)
            if implied_qty is not None:
                suggested_qty = implied_qty
                band_note = f" in {item.row_band}" if item.row_band else ""
                reasons.append(
                    f"Likely misaligned Qty{band_note}: read {item.qty}, but "
                    f"Amount {_format_rs(item.printed_amount_paise)} / Net Rate "
                    f"{_format_rs(_compute_unit_cost_paise(item.rate_paise, item.dis_pct))} = "
                    f"Qty {implied_qty} (check row alignment)"
                )
            else:
                reason = (
                    f"Row amount mismatch: printed {_format_rs(item.printed_amount_paise)}, "
                    f"expected {_format_rs(expected_rows[idx])} "
                    f"(Qty {item.qty} x {_format_rs(item.rate_paise)}, Dis {item.dis_pct}%)"
                )
                if idx in healed_row_indices:
                    reason += f"; substituting {_format_rs(expected_rows[idx])} reconciles subtotal"
                reasons.append(reason)

        if is_medical:
            missing_fields: List[str] = []
            if not item.batch_no or not item.batch_no.strip():
                missing_fields.append("batch_no")
            if not item.expiry_date or not item.expiry_date.strip():
                missing_fields.append("expiry_date")
            if missing_fields:
                block_status = "needs_review"
                reasons.append(f"Medical item missing {' and '.join(missing_fields)}")

        cost_paise = _compute_unit_cost_paise(item.rate_paise, item.dis_pct)
        if item.mrp_paise > 0:
            unit_profit_paise = item.mrp_paise - cost_paise
            margin_pct = (
                (Decimal(unit_profit_paise) * _HUNDRED / Decimal(item.mrp_paise))
                .quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
            )
            line_mrp_paise = round_half_up(item.qty * Decimal(item.mrp_paise))
            line_cost_paise = round_half_up(item.qty * Decimal(cost_paise))
            total_mrp_value_paise += line_mrp_paise
            expected_profit_paise += line_mrp_paise - line_cost_paise
        else:
            unit_profit_paise = 0
            margin_pct = _ZERO

        slab_pct = item.sgst_pct + item.cgst_pct + item.igst_pct
        gst_rate_bps = int((slab_pct * _HUNDRED).quantize(_ONE, rounding=ROUND_HALF_UP))

        reconciled_items.append(
            ReconciledItem(
                sn=item.sn,
                row_band=item.row_band,
                raw_row=item.raw_row,
                sku_name=item.sku_name,
                qty=item.qty,
                unit=item.unit,
                pack=item.pack,
                batch_no=item.batch_no,
                expiry_date=item.expiry_date,
                hsn_code=item.hsn_code,
                mrp_paise=item.mrp_paise,
                rate_paise=item.rate_paise,
                cost_paise=cost_paise,
                profit_paise=unit_profit_paise,
                margin_pct=margin_pct,
                dis_pct=item.dis_pct,
                sgst_pct=item.sgst_pct,
                cgst_pct=item.cgst_pct,
                igst_pct=item.igst_pct,
                gst_rate_bps=gst_rate_bps,
                printed_amount_paise=item.printed_amount_paise,
                expected_row_paise=expected_rows[idx],
                taxable_paise=row_taxable[idx],
                sgst_paise=row_sgst[idx],
                cgst_paise=row_cgst[idx],
                igst_paise=row_igst[idx],
                block_status=block_status,
                mismatch_reason="; ".join(reasons) if reasons else None,
                suggested_fix_paise=suggested_fix_paise,
                suggested_qty=suggested_qty,
                hinglish_aliases=list(item.hinglish_aliases or []),
            )
        )

    reconciliation_passed = audit_1_passed and audit_2_passed and audit_3_passed

    return ReconciliationResult(
        invoice_no=extraction.invoice_no,
        distributor_name=extraction.distributor_name,
        buyer_name=extraction.buyer_name,
        gstin=extraction.gstin,
        invoice_date=extraction.invoice_date,
        due_date=extraction.due_date,
        payment_mode=extraction.payment_mode,
        mode=extraction.mode,
        tax_mode=tax_mode,
        items=reconciled_items,
        gst_slabs_summary=gst_slabs_summary,
        computed_subtotal_paise=computed_subtotal_paise,
        footer_subtotal_paise=footer_subtotal_paise,
        computed_total_gst_paise=computed_total_gst_paise,
        footer_total_gst_paise=footer_total_gst_paise,
        round_off_paise=round_off_paise,
        grand_total_paise=footer.grand_total_paise,
        wholesale_cost_total_paise=computed_subtotal_paise,
        total_mrp_value_paise=total_mrp_value_paise,
        expected_profit_paise=expected_profit_paise,
        audit_1_passed=audit_1_passed,
        audit_2_passed=audit_2_passed,
        audit_3_passed=audit_3_passed,
        reconciliation_passed=reconciliation_passed,
        self_healed=self_healed,
        issues=issues,
    )
