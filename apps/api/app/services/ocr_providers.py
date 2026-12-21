"""
VyaparVoice v2.0 - Pluggable Strategy Pattern + Circuit Breaker Router for Hybrid OCR.

Render 512MB invariant:
- Pure Python stdlib + `httpx` + `os` + `time` + `json` only.
- ZERO heavy SDK/ML imports (`google-genai`, `opencv-python`, `torch`, `onnxruntime`).
- Uses `httpx.AsyncClient` directly against Gemini REST API for full control over
  `thinkingConfig` (`thinkingBudget: 0`), `temperature: 0.0`, and strict timeouts.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Literal, Optional, Protocol, Tuple, runtime_checkable

import httpx

from apps.api.app.core.config import settings
from apps.api.app.services.bill_block_segmenter import (
    SegmentedBill,
    _normalize_date_str,
    normalize_expiry_date,
    segment_ocr_tokens,
)
from apps.api.app.services.bill_reconciler import (
    RawBillExtraction,
    RawBillFooter,
    RawBillItem,
    ReconciliationResult,
    reconcile_bill,
    to_paise,
)

logger = logging.getLogger("vyaparvoice_api.ocr_providers")

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_GEMINI_OCR_MODEL = "gemini-3.1-flash-lite"
GEMINI_TIMEOUT_SECONDS = 20.0
HF_TIMEOUT_SECONDS = 30.0
CIRCUIT_FAILURE_THRESHOLD = 3
CIRCUIT_OPEN_SECONDS = 900.0  # 15 minutes

EngineMode = Literal[
    "gemini_vision",
    "hf_rapidocr_fallback",
    "hf_rapidocr_primary",
    "demo_fallback",
]

_DATA_URI_RE = re.compile(r"^data:([^;]+);base64,(.*)$", re.DOTALL)

GEMINI_SYSTEM_INSTRUCTION = """You are a strict, high-precision Indian B2B distributor GST invoice OCR transcriber for Marg ERP, Tally, and handwritten/thermal bills.

CRITICAL RULES:
1. ROTATION & LAYOUT: Bills are frequently rotated 90 degrees clockwise or counter-clockwise (landscape Marg ERP / Tally printouts). Rotate mentally and read every column in its natural left-to-right orientation without losing alignment.
2. SUPPLIER vs BUYER HEADER:
   - `distributor_name`: Supplier/wholesaler printed at top-left (e.g., "SINGHAL AGENCIES").
   - `gstin`: Supplier's 15-character GSTIN (e.g., "08AWJPG0868P1ZW").
   - `buyer_name`: Retailer/buyer printed at top-right (e.g., "M/s OM MEDICAL AND GENERAL STORE.").
   - `invoice_no`: Invoice No. (e.g., "C006564"), `invoice_date` (e.g., "19-12-2026"), `due_date`, `payment_mode` (e.g., "CASH" / "CREDIT").
3. DENSE 13-COLUMN TABLES (exact Marg ERP column order):
   Sn | Qty | Pack | Product | Batch | Exp | HSN | MRP | Rate | Dis | SGST | CGST | Amount
4. MRP vs RATE vs AMOUNT (MOST IMPORTANT — NEVER CONFUSE OR SWAP):
   - `mrp`: Printed `MRP` column — the CONSUMER RETAIL Maximum Retail Price printed on the product pack (ALWAYS the HIGHER price, e.g., "236.25", "170.00", "35.00"). This is the main selling price charged to the customer at checkout.
   - `rate`: Printed `Rate` (or PTR/PTS) column — the SHOP OWNER'S wholesale/discounted billing rate from the distributor (e.g., "58.00", "38.00", "2.55"). Used ONLY for distributor invoice reconciliation and shop owner cost/profit calculation, NEVER as the customer checkout price.
   - `dis_pct`: Printed `Dis` column — trade discount percentage given to the shop owner on `rate` (e.g., "0.00" or "10.00").
   - `printed_amount`: Printed `Amount` column — equals `Qty × Rate` (after `Dis`), NOT `Qty × MRP`.
   - NEVER copy `rate` into `mrp` and NEVER copy `mrp` into `rate`.
5. BLANK CELLS & PACK FORMAT VERBATIM: If a `Pack` cell (or `Batch`, `Exp`, `Dis`) is blank, set `"pack": null`. NEVER shift `Product` into `Pack` or shift `Rate` into `MRP`. Copy the FULL `Pack` text verbatim including unit suffixes and Marg ERP multipliers (e.g., `"1*10"`, `"10*1"`, `"10CAP"`, `"1*30ML"`, `"1*100M"`, `"10 GM"`, `"100ML"`, `"60 ML"`, `"15 GM"`, `"1 PCS"`) — NEVER drop `"1*"`, `"CAP"`, `"GM"`, `"ML"`, or `"PCS"`. Read every digit of `batch_no` carefully without dropping repeated digits (e.g., `"26861054"`).
   NOTE ON MEDICINE STRENGTH vs PACK: In `"ITRACHEM 200 CAP"` with Pack `"10CAP"`, `200` is the 200mg strength and `10CAP` is the pack of 10 capsules per strip.
   Example row WITH Pack:   Sn=1, Qty="1", Pack="10CAP", Product="ITRACHEM 200 CAP", Batch="SPA260573", Exp="1/28", HSN="3004", MRP="236.25", Rate="58.00", Dis="0.00", SGST="2.50", CGST="2.50", Amount="58.00".
   Example row BLANK Pack:  Sn=2, Qty="1", Pack=null,    Product="ITRACIP 200TAB 10*", Batch="26S3GCA057", Exp="1/28", HSN="3004", MRP="236.25", Rate="97.00", Dis="0.00", SGST="2.50", CGST="2.50", Amount="97.00".
6. SPECIAL NOTATIONS: Preserve `<Lot>`, `10*`, free quantities (`10+1`, `5+1`), and scheme text verbatim inside `sku_name`, `pack`, or `batch_no` without corrupting numeric columns.
7. ZERO MATH / VERBATIM ONLY: NEVER calculate, infer, round, or "correct" any printed number. Read `qty`, `mrp`, `rate`, `dis_pct`, `sgst_pct`, `cgst_pct`, `printed_amount`, `subtotal`, `total_sgst`, `total_cgst`, `round_off`, and `grand_total` strictly verbatim as strings. Note: `round_off` is signed (e.g. "0.11" if SUB TOTAL + SGST + CGST = 633.89 and GRAND TOTAL = 634.00).
8. MULTI-IMAGE BLOCKS: If 3 images are provided (Header, Table, Footer), combine them into one unified invoice JSON.
9. VISIBLE ALIGNMENT GRID & ROW-LOCKED READING (PREVENT BORDERLESS ROW SHIFTING):
   - Images may include translucent blue horizontal row guides with matching `R1`, `R2`, `R3`... badges on BOTH opposite edges and faint dashed teal column guides.
   - FIRST read and output `column_headers` left-to-right from the table header row to lock every column position.
   - For EVERY product row, stay strictly inside ONE `R#` band from the left `R#` badge to the right `R#` badge.
   - Record `"row_band": "R#"` and `"raw_row"` (a verbatim pipe-delimited transcription of ALL visible cells left-to-right inside that single band) BEFORE assigning `qty`, `mrp`, `rate`, or `printed_amount`.
   - NEVER borrow a `Qty`, `Pack`, `MRP`, `Rate`, or `Amount` from the band above or below. Double-check visually that `Qty * Rate * (1 - Dis/100)` agrees with `Amount` for that exact same row.

Return ONLY valid JSON matching this schema:
{
  "invoice_no": "string",
  "distributor_name": "string",
  "buyer_name": "string or null",
  "gstin": "string or null",
  "invoice_date": "YYYY-MM-DD or printed date string",
  "due_date": "YYYY-MM-DD or printed date string or null",
  "payment_mode": "string or null",
  "tax_mode": "exclusive" | "inclusive" | null,
  "column_headers": ["Sn", "Qty", "Pack", "Product", "Batch", "Exp", "HSN", "MRP", "Rate", "Dis", "SGST", "CGST", "Amount"],
  "items": [
    {
      "sn": "string or int or null",
      "row_band": "string or null (e.g. 'R4' matching left/right grid badge)",
      "raw_row": "string or null (verbatim pipe-delimited cells left-to-right in this band)",
      "sku_name": "string",
      "qty": "string",
      "unit": "string (e.g. pcs, strip, tab, pkt, peti, kg, g, L, ml, coil, m)",
      "pack": "string or null (e.g. '10CAP', '10 GM', '100ML', or null when blank)",
      "batch_no": "string or null",
      "expiry_date": "string or null (e.g. '1/28', '08/27', or '2028-01-31')",
      "hsn_code": "string or null",
      "mrp": "string (CONSUMER Maximum Retail Price from MRP column, rupees e.g. '236.25')",
      "rate": "string (WHOLESALE shop-owner purchase Rate column, rupees e.g. '58.00')",
      "dis_pct": "string (e.g. '0.00' or '10.00')",
      "sgst_pct": "string (e.g. '2.50' or '9.00')",
      "cgst_pct": "string (e.g. '2.50' or '9.00')",
      "igst_pct": "string (e.g. '0.00')",
      "printed_amount": "string (wholesale billed Amount = Qty * Rate, rupees e.g. '58.00')",
      "hinglish_aliases": ["string (3-5 spoken Hindi Devanagari + Roman Hinglish aliases, e.g. 'itrachem', 'इट्रैकैम', 'itrachem capsule')"]
    }
  ],
  "footer": {
    "subtotal": "string (rupees, e.g. '598.95')",
    "total_sgst": "string (rupees, e.g. '17.47')",
    "total_cgst": "string (rupees, e.g. '17.47')",
    "total_igst": "string (rupees, e.g. '0.00')",
    "total_gst": "string or null (rupees, e.g. '34.94')",
    "round_off": "string (rupees, signed e.g. '0.11' or '-0.25')",
    "grand_total": "string (rupees, e.g. '634.00')",
    "gst_slabs": [
      {
        "slab": "string (e.g. 'GST 5.00')",
        "total": "string",
        "sgst": "string",
        "cgst": "string",
        "total_gst": "string"
      }
    ]
  }
}"""


class OcrProviderError(Exception):
    """Raised when an OCR provider fails (HTTP 429/5xx, timeout, missing key, bad payload)."""

    def __init__(
        self,
        message: str,
        *,
        status_code: Optional[int] = None,
        reason: str = "provider_error",
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.reason = reason


@runtime_checkable
class BaseOcrExtractor(Protocol):
    """Strategy interface for pluggable OCR extractors."""

    name: str

    async def extract(self, request: Any) -> RawBillExtraction:
        ...


@dataclass
class OcrRouteResult:
    """Result returned by OcrRouter including provenance and latency."""

    extraction: Optional[RawBillExtraction]
    reconciliation: Optional[ReconciliationResult]
    engine_mode: EngineMode
    latency_ms: int
    error: Optional[str] = None


def _strip_data_uri(b64_data: str, default_mime: str = "image/jpeg") -> Tuple[str, str]:
    """Strip optional `data:<mime>;base64,` prefix and return `(mime_type, raw_b64)`."""
    cleaned = b64_data.strip()
    m = _DATA_URI_RE.match(cleaned)
    if m:
        return m.group(1).strip() or default_mime, m.group(2).strip()
    return default_mime, cleaned


def _parse_money_field(raw: Dict[str, Any], paise_key: str, rupee_keys: Tuple[str, ...]) -> int:
    """Convert either an explicit integer paise field or a rupee string/Decimal via to_paise."""
    if paise_key in raw and raw[paise_key] is not None and raw[paise_key] != "":
        val = raw[paise_key]
        if isinstance(val, int) and not isinstance(val, bool):
            return val
        text = str(val).strip()
        if text.lstrip("-").isdigit():
            return int(text)
    for key in rupee_keys:
        if key in raw and raw[key] is not None and str(raw[key]).strip() != "":
            return to_paise(str(raw[key]))
    return 0


def _build_raw_extraction_from_dict(
    data: Dict[str, Any],
    mode: str = "kirana",
) -> RawBillExtraction:
    """Convert parsed Gemini JSON dict (with string numbers) into RawBillExtraction."""
    raw_items = data.get("items") or []
    items: List[RawBillItem] = []

    for row in raw_items:
        if not isinstance(row, dict):
            continue
        raw_exp = row.get("expiry_date") or row.get("exp")
        norm_exp = normalize_expiry_date(str(raw_exp)) if raw_exp else None
        if norm_exp == "" and raw_exp:
            norm_exp = str(raw_exp).strip()

        raw_pack = row.get("pack")
        pack_val = str(raw_pack).strip() if raw_pack is not None and str(raw_pack).strip() else None

        raw_batch = row.get("batch_no") or row.get("batch")
        batch_val = str(raw_batch).strip() if raw_batch is not None and str(raw_batch).strip() else None

        raw_hsn = row.get("hsn_code") or row.get("hsn")
        hsn_val = str(raw_hsn).strip() if raw_hsn is not None and str(raw_hsn).strip() else None

        raw_row_band = row.get("row_band")
        row_band_val = str(raw_row_band).strip() if raw_row_band is not None and str(raw_row_band).strip() else None

        raw_row_text = row.get("raw_row")
        raw_row_val = str(raw_row_text).strip() if raw_row_text is not None and str(raw_row_text).strip() else None

        raw_aliases = row.get("hinglish_aliases")
        parsed_aliases = (
            [str(a).strip() for a in raw_aliases if isinstance(a, (str, int, float)) and str(a).strip()]
            if isinstance(raw_aliases, list)
            else []
        )

        items.append(
            RawBillItem(
                sn=row.get("sn"),
                row_band=row_band_val,
                raw_row=raw_row_val,
                sku_name=str(row.get("sku_name") or row.get("product") or row.get("name") or "").strip(),
                qty=str(row.get("qty") if row.get("qty") not in (None, "") else "1"),
                unit=str(row.get("unit") or "pcs").strip().lower() or "pcs",
                pack=pack_val,
                batch_no=batch_val,
                expiry_date=norm_exp,
                hsn_code=hsn_val,
                mrp_paise=_parse_money_field(
                    row,
                    "mrp_paise",
                    ("mrp", "m_r_p", "max_retail_price", "retail_price"),
                ),
                rate_paise=_parse_money_field(
                    row,
                    "rate_paise",
                    ("rate", "pts", "ptr", "p_rate", "net_rate", "wholesale_rate", "purchase_rate", "discounted_rate"),
                ),
                dis_pct=str(row.get("dis_pct") if row.get("dis_pct") not in (None, "") else row.get("dis") or "0"),
                sgst_pct=str(row.get("sgst_pct") if row.get("sgst_pct") not in (None, "") else row.get("sgst") or "0"),
                cgst_pct=str(row.get("cgst_pct") if row.get("cgst_pct") not in (None, "") else row.get("cgst") or "0"),
                igst_pct=str(row.get("igst_pct") if row.get("igst_pct") not in (None, "") else row.get("igst") or "0"),
                printed_amount_paise=_parse_money_field(
                    row,
                    "printed_amount_paise",
                    ("printed_amount", "amount", "line_total", "taxable_amount", "taxable_value"),
                ),
                hinglish_aliases=parsed_aliases,
            )
        )

    raw_footer = data.get("footer") if isinstance(data.get("footer"), dict) else {}
    total_gst_val: Optional[int] = None
    if raw_footer.get("total_gst_paise") is not None:
        total_gst_val = _parse_money_field(raw_footer, "total_gst_paise", ())
    elif raw_footer.get("total_gst") not in (None, ""):
        total_gst_val = to_paise(str(raw_footer["total_gst"]))

    round_off_val: Optional[int] = None
    if raw_footer.get("round_off_paise") is not None:
        round_off_val = _parse_money_field(raw_footer, "round_off_paise", ())
    elif raw_footer.get("round_off") not in (None, ""):
        round_off_val = to_paise(str(raw_footer["round_off"]))

    footer = RawBillFooter(
        subtotal_paise=_parse_money_field(raw_footer, "subtotal_paise", ("subtotal", "sub_total")),
        total_sgst_paise=_parse_money_field(raw_footer, "total_sgst_paise", ("total_sgst", "sgst_total", "sgst")),
        total_cgst_paise=_parse_money_field(raw_footer, "total_cgst_paise", ("total_cgst", "cgst_total", "cgst")),
        total_igst_paise=_parse_money_field(raw_footer, "total_igst_paise", ("total_igst", "igst_total", "igst")),
        total_gst_paise=total_gst_val,
        round_off_paise=round_off_val,
        grand_total_paise=_parse_money_field(raw_footer, "grand_total_paise", ("grand_total", "net_payable", "total")),
        gst_slabs=raw_footer.get("gst_slabs") if isinstance(raw_footer.get("gst_slabs"), list) else None,
    )

    tax_mode = data.get("tax_mode")
    if tax_mode not in ("exclusive", "inclusive"):
        tax_mode = None

    raw_inv_date = str(data.get("invoice_date") or "").strip()
    norm_inv_date = _normalize_date_str(raw_inv_date) or raw_inv_date
    raw_due_date = str(data.get("due_date") or "").strip()
    norm_due_date = (_normalize_date_str(raw_due_date) or raw_due_date) if raw_due_date else None

    raw_col_headers = data.get("column_headers")
    column_schema = (
        [str(h).strip().lower() for h in raw_col_headers if str(h).strip()]
        if isinstance(raw_col_headers, list)
        else []
    )

    return RawBillExtraction(
        invoice_no=str(data.get("invoice_no") or "").strip(),
        distributor_name=str(data.get("distributor_name") or "").strip(),
        buyer_name=str(data.get("buyer_name") or "").strip() or None,
        gstin=str(data.get("gstin") or "").strip() or None,
        invoice_date=norm_inv_date,
        due_date=norm_due_date,
        payment_mode=str(data.get("payment_mode") or "").strip() or None,
        mode=str(data.get("mode") or mode or "kirana").strip().lower(),
        tax_mode=tax_mode,
        items=items,
        footer=footer,
        column_schema=column_schema,
        has_pack_col=any("pack" in c for c in column_schema) or any(it.pack for it in items),
    )


def _segmented_bill_to_extraction(
    segmented: SegmentedBill,
    mode: str = "kirana",
) -> RawBillExtraction:
    """Convert SegmentedBill from bill_block_segmenter into RawBillExtraction."""
    header = segmented.header or {}
    footer_dict = segmented.footer or {}

    items: List[RawBillItem] = []
    for row in segmented.items:
        unit_val = str(row.get("pack_unit") or "pcs").strip().lower() or "pcs"
        items.append(
            RawBillItem(
                sn=row.get("sn") or None,
                sku_name=str(row.get("product") or "").strip(),
                qty=str(row.get("qty") or "1"),
                unit=unit_val,
                pack=str(row["pack"]).strip() if row.get("pack") else None,
                batch_no=str(row.get("batch_no") or row.get("batch") or "").strip() or None,
                expiry_date=str(row.get("expiry_date") or row.get("exp") or "").strip() or None,
                hsn_code=str(row.get("hsn_code") or row.get("hsn") or "").strip() or None,
                mrp_paise=to_paise(row.get("mrp")),
                rate_paise=to_paise(row.get("rate")),
                dis_pct=str(row.get("dis") or "0"),
                sgst_pct=str(row.get("sgst") or "0"),
                cgst_pct=str(row.get("cgst") or "0"),
                printed_amount_paise=to_paise(row.get("amount")),
            )
        )

    round_off_raw = footer_dict.get("round_off")
    footer = RawBillFooter(
        subtotal_paise=to_paise(footer_dict.get("subtotal")),
        total_sgst_paise=to_paise(footer_dict.get("sgst_total")),
        total_cgst_paise=to_paise(footer_dict.get("cgst_total")),
        round_off_paise=to_paise(round_off_raw) if round_off_raw not in (None, "") else None,
        grand_total_paise=to_paise(footer_dict.get("grand_total")),
    )

    return RawBillExtraction(
        invoice_no=str(header.get("invoice_no") or "").strip(),
        distributor_name=str(header.get("distributor_name") or "").strip(),
        gstin=str(header.get("gstin") or "").strip() or None,
        invoice_date=str(header.get("invoice_date") or "").strip(),
        mode=mode,
        items=items,
        footer=footer,
        column_schema=list(segmented.column_schema or []),
        has_pack_col=bool(segmented.has_pack_col),
        column_anchors=segmented.column_anchors or None,
    )


class GeminiStrictExtractor:
    """
    Gemini REST API extractor using `httpx.AsyncClient` directly.
    Supports single-image and bundled `block_by_block` (3 inlineData parts in 1 request).
    """

    name: str = "gemini_vision"

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        timeout: float = GEMINI_TIMEOUT_SECONDS,
    ) -> None:
        self._explicit_api_key = api_key
        self._explicit_model = model
        self.timeout = timeout

    def _get_api_key(self) -> Optional[str]:
        if self._explicit_api_key is not None:
            return self._explicit_api_key.strip() or None
        env_key = os.getenv("GEMINI_API_KEY")
        if env_key and env_key.strip():
            return env_key.strip()
        return getattr(settings, "GEMINI_API_KEY", None)

    def _get_model(self) -> str:
        if self._explicit_model:
            return self._explicit_model
        return os.getenv("GEMINI_OCR_MODEL", DEFAULT_GEMINI_OCR_MODEL).strip() or DEFAULT_GEMINI_OCR_MODEL

    def is_configured(self) -> bool:
        return bool(self._get_api_key())

    def _build_parts(self, request: Any) -> List[Dict[str, Any]]:
        mode = getattr(request, "mode", "kirana") or "kirana"
        capture_mode = getattr(request, "capture_mode", "single") or "single"
        blocks = getattr(request, "blocks", None) or {}
        image_b64 = getattr(request, "image_b64", None)

        parts: List[Dict[str, Any]] = []

        if capture_mode == "block_by_block" and isinstance(blocks, dict) and any(
            blocks.get(k) for k in ("header_b64", "table_b64", "footer_b64")
        ):
            parts.append(
                {
                    "text": (
                        f"Store mode: {mode}. Extract this distributor bill from the 3 bundled "
                        "crop images (1: Header, 2: Line-Item Table, 3: Footer/GST Summary). "
                        "Transcribe every printed number verbatim as strings."
                    )
                }
            )
            for key in ("header_b64", "table_b64", "footer_b64"):
                b64_val = blocks.get(key)
                if b64_val:
                    mime, raw_b64 = _strip_data_uri(str(b64_val))
                    parts.append({"inlineData": {"mimeType": mime, "data": raw_b64}})
        elif image_b64:
            parts.append(
                {
                    "text": (
                        f"Store mode: {mode}. Extract this distributor bill image into the "
                        "specified JSON schema. Transcribe every printed number verbatim as strings."
                    )
                }
            )
            mime, raw_b64 = _strip_data_uri(str(image_b64))
            parts.append({"inlineData": {"mimeType": mime, "data": raw_b64}})
        else:
            raise OcrProviderError("No image_b64 or blocks provided for OCR.", reason="missing_image")

        return parts

    def _build_payload(
        self,
        request: Any,
        *,
        include_media_resolution: bool = True,
        extra_user_instruction: Optional[str] = None,
    ) -> Dict[str, Any]:
        parts = self._build_parts(request)
        if extra_user_instruction:
            parts.insert(0, {"text": extra_user_instruction})
        gen_config: Dict[str, Any] = {
            "temperature": 0.0,
            "responseMimeType": "application/json",
            "thinkingConfig": {"thinkingBudget": 0},
        }
        if include_media_resolution:
            gen_config["mediaResolution"] = "MEDIA_RESOLUTION_HIGH"
        return {
            "systemInstruction": {
                "parts": [{"text": GEMINI_SYSTEM_INSTRUCTION}],
            },
            "contents": [
                {
                    "role": "user",
                    "parts": parts,
                }
            ],
            "generationConfig": gen_config,
        }

    async def _post_gemini_json(
        self,
        payload: Dict[str, Any],
        headers: Dict[str, str],
        url: str,
    ) -> Dict[str, Any]:
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                resp = await client.post(url, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise OcrProviderError(
                f"Gemini OCR timed out after {self.timeout}s",
                reason="timeout",
            ) from exc
        except httpx.RequestError as exc:
            raise OcrProviderError(
                f"Gemini OCR network error: {exc}",
                reason="network_error",
            ) from exc

        # Safe 1-time fallback if a model rejects `mediaResolution` with HTTP 400
        if (
            resp.status_code == 400
            and "mediaResolution" in (payload.get("generationConfig") or {})
            and "mediaresolution" in resp.text.lower()
        ):
            fallback_payload = dict(payload)
            gen_cfg = dict(payload.get("generationConfig") or {})
            gen_cfg.pop("mediaResolution", None)
            fallback_payload["generationConfig"] = gen_cfg
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                resp = await client.post(url, json=fallback_payload, headers=headers)

        if resp.status_code == 429:
            raise OcrProviderError(
                "Gemini OCR rate limited (HTTP 429)",
                status_code=429,
                reason="rate_limited",
            )
        if resp.status_code >= 500:
            raise OcrProviderError(
                f"Gemini OCR server error (HTTP {resp.status_code})",
                status_code=resp.status_code,
                reason="server_error",
            )
        if resp.status_code >= 400:
            raise OcrProviderError(
                f"Gemini OCR client error (HTTP {resp.status_code})",
                status_code=resp.status_code,
                reason="client_error",
            )

        try:
            body = json.loads(resp.text, parse_float=str)
            candidates = body.get("candidates") or []
            parts = (candidates[0].get("content") or {}).get("parts") or []
            raw_text = "".join(str(p.get("text") or "") for p in parts).strip()
            if raw_text.startswith("```"):
                raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.DOTALL).strip()
            parsed = json.loads(raw_text, parse_float=str)
            if not isinstance(parsed, dict):
                raise ValueError("Gemini OCR response JSON must be an object")
            return parsed
        except Exception as exc:
            raise OcrProviderError(
                f"Invalid Gemini OCR JSON payload: {exc}",
                reason="invalid_json",
            ) from exc

    async def extract(self, request: Any) -> RawBillExtraction:
        api_key = self._get_api_key()
        if not api_key:
            raise OcrProviderError("GEMINI_API_KEY is not configured.", reason="missing_key")

        model = self._get_model()
        url = f"{GEMINI_API_BASE}/{model}:generateContent"
        payload = self._build_payload(request)
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        }
        parsed = await self._post_gemini_json(payload, headers, url)
        mode = getattr(request, "mode", "kirana") or "kirana"
        return _build_raw_extraction_from_dict(parsed, mode=mode)

    async def verify_misaligned_rows(
        self,
        request: Any,
        extraction: RawBillExtraction,
        reconciliation: ReconciliationResult,
    ) -> Optional[RawBillExtraction]:
        """
        Targeted 1-retry alignment verification pass executed ONLY when Audit 1
        flags arithmetic mismatches (e.g. borderless row drift where Qty was read
        from an adjacent row). Re-traces each flagged R# band strictly left-to-right.
        """
        api_key = self._get_api_key()
        if not api_key:
            return None

        flagged_lines: List[str] = []
        for idx, rec_item in enumerate(reconciliation.items):
            if rec_item.block_status != "needs_review" or rec_item.suggested_fix_paise is None:
                continue
            band = f" ({rec_item.row_band})" if rec_item.row_band else ""
            qty_hint = (
                f" [Check Qty carefully: Amount/NetRate suggests {rec_item.suggested_qty}]"
                if rec_item.suggested_qty is not None
                else ""
            )
            flagged_lines.append(
                f"- Row #{idx + 1} (sn={rec_item.sn}){band} '{rec_item.sku_name}': "
                f"read qty={rec_item.qty}, rate={rec_item.rate_paise / 100:.2f}, "
                f"dis={rec_item.dis_pct}%, amount={rec_item.printed_amount_paise / 100:.2f}."
                f"{qty_hint}"
            )

        if not flagged_lines:
            return None

        instruction = (
            "ALIGNMENT VERIFICATION PASS: The following row(s) failed Qty * Rate * (1 - Dis/100) = Amount. "
            "Follow each row strictly along its horizontal baseline / R# grid band from left edge to right edge "
            "without borrowing numbers from the row above or below. Re-extract the FULL invoice JSON verbatim "
            "with corrected alignment on these rows:\n"
            + "\n".join(flagged_lines)
        )
        model = self._get_model()
        url = f"{GEMINI_API_BASE}/{model}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        }
        payload = self._build_payload(request, extra_user_instruction=instruction)
        parsed = await self._post_gemini_json(payload, headers, url)
        mode = getattr(request, "mode", "kirana") or "kirana"
        return _build_raw_extraction_from_dict(parsed, mode=mode)


class HfRapidOcrExtractor:
    """
    HuggingFace Spaces RapidOCR worker extractor.
    Receives word-level `[bbox, text, confidence]` tokens and delegates to
    `bill_block_segmenter.segment_ocr_tokens`.
    """

    name: str = "hf_rapidocr"

    def __init__(
        self,
        worker_url: Optional[str] = None,
        hf_token: Optional[str] = None,
        timeout: float = HF_TIMEOUT_SECONDS,
    ) -> None:
        self._explicit_worker_url = worker_url
        self._explicit_hf_token = hf_token
        self.timeout = timeout

    def _get_worker_url(self) -> Optional[str]:
        if self._explicit_worker_url is not None:
            return self._explicit_worker_url.strip() or None
        url = os.getenv("HF_OCR_WORKER_URL", "").strip()
        return url or None

    def _get_hf_token(self) -> Optional[str]:
        if self._explicit_hf_token is not None:
            return self._explicit_hf_token.strip() or None
        tok = os.getenv("HF_TOKEN", "").strip()
        return tok or None

    def is_configured(self) -> bool:
        return bool(self._get_worker_url())

    async def extract(
        self,
        request: Any,
        saved_anchors: Optional[Dict[str, Dict[str, float]]] = None,
    ) -> RawBillExtraction:
        worker_url = self._get_worker_url()
        if not worker_url:
            raise OcrProviderError("HF_OCR_WORKER_URL is not configured.", reason="missing_url")

        headers: Dict[str, str] = {"Content-Type": "application/json"}
        hf_token = self._get_hf_token()
        if hf_token:
            headers["Authorization"] = f"Bearer {hf_token}"

        mode = getattr(request, "mode", "kirana") or "kirana"
        capture_mode = getattr(request, "capture_mode", "single") or "single"
        blocks = getattr(request, "blocks", None)
        image_b64 = getattr(request, "image_b64", None)

        payload: Dict[str, Any] = {
            "mode": mode,
            "capture_mode": capture_mode,
        }
        if image_b64:
            _, raw_b64 = _strip_data_uri(str(image_b64))
            payload["image_b64"] = raw_b64
        if isinstance(blocks, dict) and blocks:
            payload["blocks"] = {
                k: _strip_data_uri(str(v))[1] for k, v in blocks.items() if v
            }
        if not payload.get("image_b64") and not payload.get("blocks"):
            raise OcrProviderError("No image_b64 or blocks provided for HF OCR.", reason="missing_image")

        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                resp = await client.post(worker_url, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise OcrProviderError(
                f"HF RapidOCR timed out after {self.timeout}s",
                reason="timeout",
            ) from exc
        except httpx.RequestError as exc:
            raise OcrProviderError(
                f"HF RapidOCR network error: {exc}",
                reason="network_error",
            ) from exc

        if resp.status_code >= 400:
            raise OcrProviderError(
                f"HF RapidOCR HTTP {resp.status_code}",
                status_code=resp.status_code,
                reason="rate_limited" if resp.status_code == 429 else "server_error",
            )

        try:
            data = resp.json()
            tokens = data.get("tokens") if isinstance(data, dict) else data
            if not isinstance(tokens, list):
                raise ValueError("HF RapidOCR response missing tokens list")
        except Exception as exc:
            raise OcrProviderError(
                f"Invalid HF RapidOCR JSON payload: {exc}",
                reason="invalid_json",
            ) from exc

        anchors = saved_anchors or getattr(request, "saved_anchors", None)
        segmented = segment_ocr_tokens(tokens, mode=mode, saved_anchors=anchors)
        return _segmented_bill_to_extraction(segmented, mode=mode)


class OcrRouter:
    """
    Circuit-breaker + priority waterfall router between GeminiStrictExtractor
    and HfRapidOcrExtractor.
    """

    def __init__(
        self,
        gemini_extractor: Optional[GeminiStrictExtractor] = None,
        hf_extractor: Optional[HfRapidOcrExtractor] = None,
        failure_threshold: int = CIRCUIT_FAILURE_THRESHOLD,
        circuit_open_seconds: float = CIRCUIT_OPEN_SECONDS,
    ) -> None:
        self.gemini = gemini_extractor or GeminiStrictExtractor()
        self.hf = hf_extractor or HfRapidOcrExtractor()
        self.failure_threshold = failure_threshold
        self.circuit_open_seconds = circuit_open_seconds
        self._gemini_consecutive_failures: int = 0
        self._gemini_circuit_open_until: float = 0.0

    def get_priority(self) -> Literal["gemini_first", "hf_first"]:
        raw = os.getenv("OCR_PRIORITY", "gemini_first").strip().lower()
        return "hf_first" if raw == "hf_first" else "gemini_first"

    def is_gemini_circuit_open(self, now: Optional[float] = None) -> bool:
        current = time.monotonic() if now is None else now
        if self._gemini_circuit_open_until <= 0.0:
            return False
        if current >= self._gemini_circuit_open_until:
            # Cooldown expired: allow half-open probe
            self._gemini_circuit_open_until = 0.0
            self._gemini_consecutive_failures = 0
            return False
        return True

    def _record_gemini_failure(self, now: Optional[float] = None) -> None:
        current = time.monotonic() if now is None else now
        self._gemini_consecutive_failures += 1
        if self._gemini_consecutive_failures >= self.failure_threshold:
            self._gemini_circuit_open_until = current + self.circuit_open_seconds
            logger.warning(
                "Gemini OCR circuit opened for %.0fs after %d consecutive failures.",
                self.circuit_open_seconds,
                self._gemini_consecutive_failures,
            )

    def _record_gemini_success(self) -> None:
        self._gemini_consecutive_failures = 0
        self._gemini_circuit_open_until = 0.0

    @staticmethod
    def _is_circuit_tripping_error(exc: Exception) -> bool:
        if isinstance(exc, OcrProviderError):
            if exc.status_code == 429 or (exc.status_code is not None and exc.status_code >= 500):
                return True
            return exc.reason in {"timeout", "missing_key", "network_error", "rate_limited", "server_error"}
        return True

    async def route(
        self,
        request: Any,
        saved_anchors: Optional[Dict[str, Dict[str, float]]] = None,
    ) -> OcrRouteResult:
        t0 = time.monotonic()
        priority = self.get_priority()

        if priority == "hf_first":
            return await self._route_hf_first(request, saved_anchors=saved_anchors, start_time=t0)
        return await self._route_gemini_first(request, saved_anchors=saved_anchors, start_time=t0)

    async def _route_gemini_first(
        self,
        request: Any,
        *,
        saved_anchors: Optional[Dict[str, Dict[str, float]]],
        start_time: float,
    ) -> OcrRouteResult:
        last_error: Optional[str] = None

        if not self.is_gemini_circuit_open():
            if not self.gemini.is_configured():
                self._record_gemini_failure()
                last_error = "GEMINI_API_KEY is not configured."
            else:
                try:
                    extraction = await self.gemini.extract(request)
                    self._record_gemini_success()
                    reconciliation = reconcile_bill(extraction)

                    # Targeted 1-retry alignment verification pass ONLY when Audit 1
                    # flags arithmetic mismatches (e.g. borderless Qty row shift).
                    has_arith_mismatch = any(
                        it.block_status == "needs_review" and it.suggested_fix_paise is not None
                        for it in reconciliation.items
                    )
                    if not reconciliation.reconciliation_passed and has_arith_mismatch:
                        try:
                            verified = await self.gemini.verify_misaligned_rows(
                                request, extraction, reconciliation
                            )
                            if verified is not None and verified.items:
                                verified_rec = reconcile_bill(verified)
                                prev_flagged = sum(
                                    1 for it in reconciliation.items if it.suggested_fix_paise is not None
                                )
                                next_flagged = sum(
                                    1 for it in verified_rec.items if it.suggested_fix_paise is not None
                                )
                                if (
                                    (verified_rec.reconciliation_passed and not reconciliation.reconciliation_passed)
                                    or next_flagged < prev_flagged
                                    or (
                                        next_flagged == prev_flagged
                                        and len(verified_rec.issues) < len(reconciliation.issues)
                                    )
                                ):
                                    extraction = verified
                                    reconciliation = verified_rec
                        except Exception as verify_exc:
                            logger.warning(
                                "Gemini alignment verification pass failed (%s); keeping initial extraction.",
                                verify_exc,
                            )

                    latency_ms = int((time.monotonic() - start_time) * 1000)
                    return OcrRouteResult(
                        extraction=extraction,
                        reconciliation=reconciliation,
                        engine_mode="gemini_vision",
                        latency_ms=latency_ms,
                    )
                except Exception as exc:
                    last_error = str(exc)
                    if self._is_circuit_tripping_error(exc):
                        self._record_gemini_failure()
                    logger.warning("GeminiStrictExtractor failed (%s); checking HF fallback.", exc)
        else:
            last_error = "Gemini OCR circuit breaker is open."

        if self.hf.is_configured():
            try:
                extraction = await self.hf.extract(request, saved_anchors=saved_anchors)
                reconciliation = reconcile_bill(extraction)
                latency_ms = int((time.monotonic() - start_time) * 1000)
                return OcrRouteResult(
                    extraction=extraction,
                    reconciliation=reconciliation,
                    engine_mode="hf_rapidocr_fallback",
                    latency_ms=latency_ms,
                )
            except Exception as exc:
                last_error = f"{last_error}; HF fallback failed: {exc}" if last_error else str(exc)
                logger.warning("HfRapidOcrExtractor fallback failed: %s", exc)

        latency_ms = int((time.monotonic() - start_time) * 1000)
        return OcrRouteResult(
            extraction=None,
            reconciliation=None,
            engine_mode="demo_fallback",
            latency_ms=latency_ms,
            error=last_error,
        )

    async def _route_hf_first(
        self,
        request: Any,
        *,
        saved_anchors: Optional[Dict[str, Dict[str, float]]],
        start_time: float,
    ) -> OcrRouteResult:
        hf_extraction: Optional[RawBillExtraction] = None
        hf_reconciliation: Optional[ReconciliationResult] = None
        last_error: Optional[str] = None

        if self.hf.is_configured():
            try:
                hf_extraction = await self.hf.extract(request, saved_anchors=saved_anchors)
                hf_reconciliation = reconcile_bill(hf_extraction)
                if hf_reconciliation.reconciliation_passed:
                    latency_ms = int((time.monotonic() - start_time) * 1000)
                    return OcrRouteResult(
                        extraction=hf_extraction,
                        reconciliation=hf_reconciliation,
                        engine_mode="hf_rapidocr_primary",
                        latency_ms=latency_ms,
                    )
                logger.info("HF RapidOCR reconciliation failed; escalating to GeminiStrictExtractor.")
            except Exception as exc:
                last_error = str(exc)
                logger.warning("HfRapidOcrExtractor primary failed: %s", exc)

        if not self.is_gemini_circuit_open() and self.gemini.is_configured():
            try:
                gem_extraction = await self.gemini.extract(request)
                self._record_gemini_success()
                gem_reconciliation = reconcile_bill(gem_extraction)
                latency_ms = int((time.monotonic() - start_time) * 1000)
                return OcrRouteResult(
                    extraction=gem_extraction,
                    reconciliation=gem_reconciliation,
                    engine_mode="gemini_vision",
                    latency_ms=latency_ms,
                )
            except Exception as exc:
                last_error = str(exc)
                if self._is_circuit_tripping_error(exc):
                    self._record_gemini_failure()
                logger.warning("Gemini escalation failed: %s", exc)

        if hf_extraction is not None and hf_reconciliation is not None:
            latency_ms = int((time.monotonic() - start_time) * 1000)
            return OcrRouteResult(
                extraction=hf_extraction,
                reconciliation=hf_reconciliation,
                engine_mode="hf_rapidocr_primary",
                latency_ms=latency_ms,
                error=last_error,
            )

        latency_ms = int((time.monotonic() - start_time) * 1000)
        return OcrRouteResult(
            extraction=None,
            reconciliation=None,
            engine_mode="demo_fallback",
            latency_ms=latency_ms,
            error=last_error,
        )
