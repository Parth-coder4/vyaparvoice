"""
VyaparVoice v2.0 - Hybrid Distributor Bill OCR Vision & Hinglish Voice Edit Service.
Contract Version: v1.1 (FEAT-2, E9, W4, R2, C2, C4 + Hybrid 3-Way GST Reconciler).

Features:
1. Pluggable OcrRouter (GeminiStrictExtractor REST + HfRapidOcrExtractor) with
   3-failure / 900s circuit breaker and hf_first reconciliation waterfall.
2. SQLite WAL Distributor Template Memory (`bill_template_store`).
3. Deterministic 3-way Indian GST checksum & self-healing audit (`bill_reconciler`).
4. Visible offline_fallback / cloud mode for Kirana demo bill INV-8821
   (Mahalaxmi Distributors, 2026-11-23) with zero-LLM-math integer paise.
"""

from decimal import Decimal
import logging
import re
import time
from typing import Any, Dict, List, Literal, Optional, get_args

from pydantic import Field

from apps.api.app.core.config import settings
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.mocks.voice_ocr_stubs import (
    OcrBillDraft as StubOcrBillDraft,
    OcrItem as StubOcrItem,
    OcrParseRequest as StubOcrParseRequest,
    StockUnit,
)
from apps.api.app.services.bill_reconciler import (
    RawBillExtraction,
    RawBillItem,
    ReconciliationResult,
    reconcile_bill,
    round_half_up,
)
from apps.api.app.services.bill_template_store import get_template, upsert_template
from apps.api.app.services.ocr_providers import OcrRouter

logger = logging.getLogger("vyaparvoice_api.ocr")

_VALID_STOCK_UNITS = set(get_args(StockUnit))
_UNIT_ALIASES: Dict[str, StockUnit] = {
    "nos": "pcs",
    "no": "pcs",
    "pc": "pcs",
    "pcs": "pcs",
    "piece": "pcs",
    "pieces": "pcs",
    "ea": "pcs",
    "unit": "pcs",
    "units": "pcs",
    "strip": "strip",
    "strips": "strip",
    "strp": "strip",
    "tab": "tab",
    "tabs": "tab",
    "tablet": "tab",
    "tablets": "tab",
    "cap": "tab",
    "caps": "tab",
    "pkt": "pkt",
    "pkts": "pkt",
    "pack": "pkt",
    "packs": "pkt",
    "packet": "pkt",
    "packets": "pkt",
    "peti": "peti",
    "case": "peti",
    "box": "peti",
    "carton": "peti",
    "kg": "kg",
    "kgs": "kg",
    "g": "g",
    "gm": "g",
    "gms": "g",
    "gram": "g",
    "grams": "g",
    "l": "L",
    "ltr": "L",
    "litre": "L",
    "liter": "L",
    "litres": "L",
    "liters": "L",
    "ml": "ml",
    "coil": "coil",
    "coils": "coil",
    "m": "m",
    "mtr": "m",
    "meter": "m",
    "meters": "m",
}

_HINDI_NUMBER_WORDS: Dict[str, int] = {
    "ek": 1,
    "one": 1,
    "do": 2,
    "two": 2,
    "teen": 3,
    "three": 3,
    "char": 4,
    "chaar": 4,
    "four": 4,
    "paanch": 5,
    "panch": 5,
    "five": 5,
    "chhe": 6,
    "che": 6,
    "six": 6,
    "saat": 7,
    "seven": 7,
    "aath": 8,
    "eight": 8,
    "nau": 9,
    "nine": 9,
    "das": 10,
    "ten": 10,
    "gyarah": 11,
    "barah": 12,
    "pandrah": 15,
    "bees": 20,
}

ExtendedEngineMode = Literal[
    "gemini_vision",
    "hf_rapidocr_fallback",
    "hf_rapidocr_primary",
    "demo_fallback",
    "cloud",
    "offline_fallback",
]


class OcrParseRequest(StubOcrParseRequest):
    """Extended OCR parse request supporting single and block-by-block capture."""

    capture_mode: Literal["single", "block_by_block"] = "single"
    blocks: Optional[Dict[str, str]] = None


class OcrItem(StubOcrItem):
    """Extended OCR line item with separate consumer MRP, shop-owner cost, strength/pack, profit, and audit hints."""

    pack: Optional[str] = None
    pack_size: float = 1.0
    price_basis_qty: int = 1
    base_unit: Optional[StockUnit] = None
    strength: Optional[str] = None
    dosage_form: Optional[str] = None
    mrp_paise: Optional[int] = None
    cost_paise: Optional[int] = None
    profit_paise: Optional[int] = None
    margin_pct: Optional[float] = None
    dis_pct: Optional[float] = None
    block_status: Literal["ok", "needs_review"] = "ok"
    mismatch_reason: Optional[str] = None
    suggested_fix_paise: Optional[int] = None
    suggested_qty: Optional[float] = None
    row_band: Optional[str] = None
    hinglish_aliases: List[str] = Field(default_factory=list)


class OcrBillDraft(StubOcrBillDraft):
    """Extended OCR bill draft with hybrid engine provenance, header metadata, profit summary, and GST audit."""

    gstin: Optional[str] = None
    buyer_name: Optional[str] = None
    due_date: Optional[str] = None
    payment_mode: Optional[str] = None
    engine_mode: ExtendedEngineMode
    items: List[OcrItem] = Field(default_factory=list)
    latency_ms: int = 0
    template_hit: bool = False
    tax_mode: str = "exclusive"
    round_off_paise: int = 0
    wholesale_cost_total_paise: Optional[int] = None
    total_mrp_value_paise: Optional[int] = None
    expected_profit_paise: Optional[int] = None
    gst_slabs_summary: List[Dict[str, Any]] = Field(default_factory=list)
    reconciliation_passed: bool = True


def _normalize_stock_unit(raw_unit: Optional[str]) -> StockUnit:
    if not raw_unit:
        return "pcs"
    cleaned = raw_unit.strip()
    if cleaned in _VALID_STOCK_UNITS:
        return cleaned  # type: ignore[return-value]
    mapped = _UNIT_ALIASES.get(cleaned.lower())
    if mapped:
        return mapped
    return "pcs"


def _normalize_pack_unit(raw_pack: Optional[str]) -> Optional[StockUnit]:
    if not raw_pack:
        return None
    cleaned = raw_pack.strip()
    if cleaned in _VALID_STOCK_UNITS:
        return cleaned  # type: ignore[return-value]
    return _UNIT_ALIASES.get(cleaned.lower())


_PACK_STRIP_RE = re.compile(
    r"^\s*(\d{1,3})\s*(?:cap(?:s|sules?)?|tab(?:s|lets?)?|'s|s|\*)\s*$",
    re.IGNORECASE,
)
_PACK_STAR_STRIP_RE = re.compile(
    r"^\s*(\d{1,3})\s*[*xX×]\s*(\d{1,3})\s*(?:cap(?:s|sules?)?|tab(?:s|lets?)?|'s|s)?\s*$",
    re.IGNORECASE,
)
_PACK_VOLUME_RE = re.compile(
    r"^\s*(?:\d{1,3}\s*[*xX×]\s*)?(\d+(?:\.\d+)?)\s*(ml|m|l|ltr|g|gm|gms|gram|grams|kg|pcs|pc|nos?)\s*$",
    re.IGNORECASE,
)
_BARE_INT_RE = re.compile(r"^\s*(\d{1,3})\s*$")
_NAME_TRAILING_STAR_PACK_RE = re.compile(r"\b(\d{1,3})\s*\*(?!\d)")
_NAME_STAR_PACK_RE = re.compile(r"\b(\d{1,3})\s*[*xX×]\s*(\d{1,3})\b")
_NAME_STRENGTH_MG_RE = re.compile(
    r"\b(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|ml)\b",
    re.IGNORECASE,
)
_NAME_BARE_STRENGTH_MED_RE = re.compile(
    r"\b(\d{2,4})\s*(?:cap(?:s|sules?)?|tab(?:s|lets?)?)\b",
    re.IGNORECASE,
)


def parse_medicine_pack_and_strength(
    sku_name: Optional[str],
    pack: Optional[str],
    raw_unit: Optional[str],
    mode: str = "medical",
) -> Dict[str, Any]:
    """
    Separates medicine strength (e.g. '200mg' in 'ITRACHEM 200 CAP') from strip pack size
    (e.g. '10CAP' in Pack column or '10*' in 'ITRACIP 200TAB 10*').

    Returns dict with keys:
      unit (billed unit), base_unit, pack_unit, pack_size, price_basis_qty, strength, dosage_form.
    Never returns numeric-only garbage (like '10', '100', '60') as pack_unit.
    """
    name = (sku_name or "").strip()
    name_upper = name.upper()
    pack_str = (pack or "").strip()
    mode_lower = (mode or "kirana").strip().lower()

    if mode_lower != "medical":
        norm_unit = _normalize_stock_unit(raw_unit)
        norm_pack = _normalize_pack_unit(pack_str)
        return {
            "unit": norm_unit,
            "base_unit": norm_unit,
            "pack_unit": norm_pack or norm_unit,
            "pack_size": 1.0,
            "price_basis_qty": 1,
            "strength": None,
            "dosage_form": None,
        }

    # 1. Detect dosage form from product name / pack
    dosage_form: Optional[str] = None
    if re.search(r"\b(CAP(?:S|SULES?)?)\b|\d+CAP\b", name_upper) or re.search(r"\d+\s*CAP", pack_str.upper()):
        dosage_form = "capsule"
    elif re.search(r"\b(TAB(?:S|LETS?)?)\b|\d+TAB\b", name_upper) or re.search(r"\d+\s*TAB", pack_str.upper()):
        dosage_form = "tablet"
    elif re.search(r"\b(SYP|SYRUP|DRY\s*SYRUP)\b|\bD/S\b", name_upper):
        dosage_form = "syrup"
    elif re.search(r"\b(DRP|DRPS|DROP|DROPS)\b", name_upper):
        dosage_form = "drops"
    elif re.search(r"\b(?:[A-Z]{2,})?GEL\b", name_upper):
        dosage_form = "gel"
    elif re.search(r"\b(CREAM|CRM|OINT)\b", name_upper):
        dosage_form = "cream"
    elif re.search(r"\b(LOTION|LOT)\b", name_upper):
        dosage_form = "lotion"
    elif re.search(r"\b(INJ|INJECTION)\b", name_upper):
        dosage_form = "injection"
    elif re.search(r"\b(SYN|SYRINGE)\b", name_upper):
        dosage_form = "syringe"
    elif re.search(r"\b(OIL)\b", name_upper):
        dosage_form = "oil"
    elif re.search(r"\b(LIQ|LIQUID|SALINE|NS)\b", name_upper):
        dosage_form = "liquid"

    # 2. Extract strength (e.g. '200mg', '10g', '100ml', '60ml', '15g', '5ml')
    strength: Optional[str] = None
    m_unit_str = _NAME_STRENGTH_MG_RE.search(name)
    if m_unit_str:
        num = m_unit_str.group(1)
        u_tok = m_unit_str.group(2).lower()
        if u_tok == "gm":
            u_tok = "g"
        strength = f"{num}{u_tok}"
    elif dosage_form in ("capsule", "tablet"):
        m_bare_str = _NAME_BARE_STRENGTH_MED_RE.search(name)
        if m_bare_str:
            strength = f"{m_bare_str.group(1)}mg"

    # 3. Extract strip pack_size from Pack column (preferred) or trailing 'N*' in name.
    pack_size = 1.0
    is_strip_pack = False

    if pack_str:
        m_vol = _PACK_VOLUME_RE.match(pack_str)
        m_strip = _PACK_STRIP_RE.match(pack_str)
        m_star_strip = _PACK_STAR_STRIP_RE.match(pack_str)
        m_bare = _BARE_INT_RE.match(pack_str)
        if m_vol:
            if not strength:
                num = m_vol.group(1)
                u_tok = m_vol.group(2).lower()
                if u_tok in ("gm", "gms", "gram", "grams"):
                    u_tok = "g"
                elif u_tok == "ltr":
                    u_tok = "l"
                elif u_tok == "m" and float(num) >= 10:
                    # Marg ERP 6-char column truncation (e.g. '1*100M' -> '100ml')
                    u_tok = "ml"
                if u_tok in ("ml", "l", "g", "kg"):
                    strength = f"{num}{u_tok}"
        elif m_strip:
            n = int(m_strip.group(1))
            if 1 < n <= 200:
                pack_size = float(n)
                is_strip_pack = True
        elif m_star_strip:
            # Handle Marg ERP pack formats: '1*10', '10*1', '1x10', '1*15', '10*10'
            a = int(m_star_strip.group(1))
            b = int(m_star_strip.group(2))
            n = a * b
            if 1 < n <= 200 and (dosage_form in ("capsule", "tablet", None)):
                pack_size = float(n)
                is_strip_pack = True
        elif m_bare and dosage_form in ("capsule", "tablet"):
            # Guard against bare numeric pack strings only for caps/tabs strips (e.g. '10')
            n = int(m_bare.group(1))
            if 1 < n <= 100:
                pack_size = float(n)
                is_strip_pack = True

    if not is_strip_pack:
        m_star = _NAME_TRAILING_STAR_PACK_RE.search(name)
        if m_star and dosage_form in ("capsule", "tablet", None):
            n = int(m_star.group(1))
            if 1 < n <= 200:
                pack_size = float(n)
                is_strip_pack = True
        elif dosage_form in ("capsule", "tablet"):
            m_name_star = _NAME_STAR_PACK_RE.search(name)
            if m_name_star:
                a = int(m_name_star.group(1))
                b = int(m_name_star.group(2))
                n = a * b
                if 1 < n <= 200:
                    pack_size = float(n)
                    is_strip_pack = True

    if is_strip_pack:
        return {
            "unit": "strip",
            "base_unit": "tab",
            "pack_unit": "strip",
            "pack_size": pack_size,
            "price_basis_qty": int(pack_size),
            "strength": strength,
            "dosage_form": dosage_form,
        }

    # Tablet/capsule with blank pack & no '10*' marker: bill/stock per strip unit (pack_size=1)
    if dosage_form in ("capsule", "tablet"):
        return {
            "unit": "strip",
            "base_unit": "tab",
            "pack_unit": "strip",
            "pack_size": 1.0,
            "price_basis_qty": 1,
            "strength": strength,
            "dosage_form": dosage_form,
        }

    # Liquids, gels, creams, lotions, injections, syringes, pcs: 1 billed item = 1 sellable unit
    return {
        "unit": "pcs",
        "base_unit": "pcs",
        "pack_unit": "pcs",
        "pack_size": 1.0,
        "price_basis_qty": 1,
        "strength": strength,
        "dosage_form": dosage_form,
    }


_MED_HEADER_RE = re.compile(
    r"\b(?:medical|pharmacy|pharma|chemist|drug|medicos|surgicals?|clinic|hospital)\b",
    re.IGNORECASE,
)
_MED_ITEM_RE = re.compile(
    r"\b(?:cap|caps|capsule|capsules|tab|tabs|tablet|tablets|syp|syrup|inj|injection|"
    r"lotion|cream|oint|ointment|gel|drops?|ors|saline|syringe|syn|liq|liquid)\b|"
    r"\d+\s*(?:cap|caps|tab|tabs)\b",
    re.IGNORECASE,
)
_MED_HSN_PREFIXES = ("3001", "3002", "3003", "3004", "3005", "3006", "9018")

_ELEC_HEADER_RE = re.compile(
    r"\b(?:electricals?|electric|electronics|hardware|lighting|cables|wires|switchgear)\b",
    re.IGNORECASE,
)
_ELEC_ITEM_RE = re.compile(
    r"\b(?:mcb|wire|cable|coil|socket|switch|watt|led|bulb|fan|amp|sq\s*mm|"
    r"pvc\s*insulated|relay|capacitor|holder|regulator)\b|\b\d+(?:\.\d+)?\s*(?:mm|sqmm)\b",
    re.IGNORECASE,
)
_ELEC_HSN_PREFIXES = ("8414", "8535", "8536", "8537", "8538", "8539", "8544")

_KIRANA_HEADER_RE = re.compile(
    r"\b(?:kirana|grocery|groceries|provisions?|supermarket|dairy|fmcg)\b",
    re.IGNORECASE,
)
_KIRANA_ITEM_RE = re.compile(
    r"\b(?:atta|chini|sugar|tel|oil|dal|rice|chawal|namak|salt|masala|biscuit|"
    r"parle|maggi|noodles?|chai|tea|soap|sabun|shampoo|detergent|surf|milk|ghee|"
    r"besan|sooji|poha|coffee|sarso|fortune|aashirvaad)\b",
    re.IGNORECASE,
)
_KIRANA_HSN_PREFIXES = ("04", "09", "10", "11", "15", "17", "19", "21", "3401")


def is_pharma_ocr_item(
    sku_name: Optional[str],
    hsn_code: Optional[str] = None,
    pack: Optional[str] = None,
) -> bool:
    """True when an OCR line item carries pharmaceutical HSN (3001-3006, 9018) or dosage cues."""
    hsn = re.sub(r"\D", "", str(hsn_code or ""))
    if hsn.startswith(_MED_HSN_PREFIXES):
        return True
    name = str(sku_name or "")
    pack_str = str(pack or "")
    return bool(_MED_ITEM_RE.search(name) or (pack_str and _PACK_STRIP_RE.match(pack_str)))


def infer_bill_mode(reconciliation: Any, fallback_mode: str = "kirana") -> str:
    """
    Deterministically detect bill mode ('medical' | 'electrical' | 'kirana') from
    extracted HSN codes, item names/packs, and header text so a pharmacy bill scanned
    while the POS toggle defaults to 'kirana' is still classified as 'medical'.
    """
    norm_fallback = (fallback_mode or "kirana").strip().lower()
    if norm_fallback not in ("kirana", "medical", "electrical"):
        norm_fallback = "kirana"

    header_text = " ".join(
        str(getattr(reconciliation, field, "") or "")
        for field in ("distributor_name", "buyer_name")
    )
    items = list(getattr(reconciliation, "items", None) or [])

    med_header = bool(_MED_HEADER_RE.search(header_text))
    elec_header = bool(_ELEC_HEADER_RE.search(header_text))
    kirana_header = bool(_KIRANA_HEADER_RE.search(header_text))

    med_hits = 0
    elec_hits = 0
    kirana_hits = 0

    for it in items:
        name = str(getattr(it, "sku_name", "") or "")
        hsn = re.sub(r"\D", "", str(getattr(it, "hsn_code", "") or ""))
        pack = str(getattr(it, "pack", "") or "")

        if is_pharma_ocr_item(name, hsn, pack):
            med_hits += 1
        if hsn.startswith(_ELEC_HSN_PREFIXES) or _ELEC_ITEM_RE.search(name):
            elec_hits += 1
        if hsn.startswith(_KIRANA_HSN_PREFIXES) or _KIRANA_ITEM_RE.search(name):
            kirana_hits += 1

    if not items:
        if med_header and not elec_header:
            return "medical"
        if elec_header and not med_header:
            return "electrical"
        if kirana_header and not med_header and not elec_header:
            return "kirana"
        return norm_fallback

    med_score = (3 if med_header else 0) + (2 * med_hits)
    elec_score = (3 if elec_header else 0) + (2 * elec_hits)
    kirana_score = (2 if kirana_header else 0) + (2 * kirana_hits)
    min_ratio_hits = max(1, int(len(items) * 0.4 + 0.999999))  # ceil(40% of items)

    if (
        med_hits > 0
        and (med_hits >= min_ratio_hits or (med_header and med_hits >= 1))
        and med_score >= elec_score
        and med_score > kirana_score
    ):
        return "medical"
    if (
        elec_hits > 0
        and (elec_hits >= min_ratio_hits or (elec_header and elec_hits >= 1))
        and elec_score > med_score
        and elec_score > kirana_score
    ):
        return "electrical"
    if (
        kirana_hits > 0
        and kirana_hits >= min_ratio_hits
        and kirana_score > med_score
        and kirana_score > elec_score
    ):
        return "kirana"
    return norm_fallback


def _extract_voice_qty(voice_correction: str) -> Optional[Decimal]:
    vc_lower = voice_correction.lower()
    matches = re.findall(r"\b(\d+(?:\.\d+)?)\b", vc_lower)
    if matches:
        # Prefer the last numeric value in corrections like "10 peti nahi, aath (8) peti"
        return Decimal(matches[-1])
    for word, val in _HINDI_NUMBER_WORDS.items():
        if re.search(rf"\b{re.escape(word)}\b", vc_lower):
            return Decimal(val)
    return None


def _find_target_item_index(items: List[RawBillItem], voice_correction: str) -> Optional[int]:
    if not items:
        return None
    vc_tokens = {
        tok for tok in re.findall(r"[a-z0-9]+", voice_correction.lower()) if len(tok) >= 3
    }
    best_idx: Optional[int] = None
    best_score = 0
    for idx, item in enumerate(items):
        name_tokens = {
            tok for tok in re.findall(r"[a-z0-9]+", item.sku_name.lower()) if len(tok) >= 3
        }
        score = len(vc_tokens & name_tokens)
        if score > best_score:
            best_score = score
            best_idx = idx
    if best_idx is not None:
        return best_idx
    return 0 if len(items) == 1 else None


def _apply_voice_correction_to_extraction(
    extraction: RawBillExtraction,
    voice_correction: Optional[str],
) -> tuple[RawBillExtraction, int, Optional[str]]:
    """
    Apply Hinglish voice quantity edit to a scanned RawBillExtraction using
    strict Decimal integer-paise math, returning (updated_extraction, delta_paise, voice_note).
    """
    if not voice_correction or not extraction.items:
        return extraction, 0, None

    new_qty = _extract_voice_qty(voice_correction)
    target_idx = _find_target_item_index(extraction.items, voice_correction)
    if new_qty is None or target_idx is None:
        return extraction, 0, None

    target = extraction.items[target_idx]
    old_qty = target.qty
    if new_qty == old_qty:
        return extraction, 0, None

    old_amount_paise = target.printed_amount_paise
    if target.rate_paise > 0:
        dis_factor = (Decimal("100") - target.dis_pct) / Decimal("100")
        new_amount_paise = round_half_up(new_qty * Decimal(target.rate_paise) * dis_factor)
    elif old_qty > Decimal("0"):
        new_amount_paise = round_half_up((Decimal(old_amount_paise) * new_qty) / old_qty)
    else:
        new_amount_paise = old_amount_paise

    delta_paise = new_amount_paise - old_amount_paise
    target.qty = new_qty
    target.printed_amount_paise = new_amount_paise

    if extraction.footer.subtotal_paise > 0:
        extraction.footer.subtotal_paise = max(0, extraction.footer.subtotal_paise + delta_paise)
    if extraction.footer.grand_total_paise > 0:
        extraction.footer.grand_total_paise = max(0, extraction.footer.grand_total_paise + delta_paise)

    delta_rs = abs(delta_paise) // 100
    sign = "-" if delta_paise < 0 else "+"
    voice_note = (
        f"{target.sku_name} corrected from {old_qty} {target.unit} to "
        f"{new_qty} {target.unit} via Hinglish voice edit ({sign}Rs {delta_rs})"
    )
    return extraction, delta_paise, voice_note


class OcrVisionService:
    """
    Distributor Invoice OCR Parser with Hybrid Pluggable Providers,
    SQLite WAL Template Memory, and Deterministic 3-Way GST Reconciliation.
    """

    def __init__(self, router: Optional[OcrRouter] = None) -> None:
        self.api_key = settings.GEMINI_API_KEY
        self.reference_date = settings.DEMO_REFERENCE_DATE or "2026-11-23"
        self.router = router or OcrRouter()

    async def parse_bill(
        self,
        req: OcrParseRequest,
        db: Optional[Any] = None,
        shop_id: str = "demo-shop",
    ) -> OcrBillDraft:
        """
        Parses distributor invoice:
        - Preserves deterministic INV-8821 Kirana demo bill when `demo_bill_id` is set
          or when no image/blocks are supplied.
        - Routes real scanned bills through OcrRouter -> bill_reconciler -> bill_template_store.
        - Applies deterministic Hinglish voice correction and re-runs bill_reconciler.
        """
        has_visual_input = bool(
            req.image_b64 or (isinstance(req.blocks, dict) and any(req.blocks.values()))
        )

        if has_visual_input and not req.demo_bill_id:
            route_result = await self.router.route(req)
            if route_result.extraction is not None and route_result.reconciliation is not None:
                extraction = route_result.extraction
                reconciliation = route_result.reconciliation
                template_hit = False

                if db is not None and extraction.distributor_name:
                    try:
                        existing_tpl = await get_template(
                            db, extraction.distributor_name, shop_id=shop_id
                        )
                        template_hit = existing_tpl is not None
                    except Exception as exc:
                        logger.warning("Template lookup failed: %s", exc)

                delta_paise = 0
                voice_note: Optional[str] = None
                if req.voice_correction:
                    extraction, delta_paise, voice_note = _apply_voice_correction_to_extraction(
                        extraction,
                        req.voice_correction,
                    )
                    reconciliation = reconcile_bill(extraction)

                resolved_mode = infer_bill_mode(reconciliation, req.mode)
                if resolved_mode != req.mode:
                    logger.info(
                        "OCR auto-detected bill mode '%s' (requested '%s') for invoice '%s'",
                        resolved_mode,
                        req.mode,
                        reconciliation.invoice_no,
                    )

                if (
                    db is not None
                    and extraction.distributor_name
                    and reconciliation.reconciliation_passed
                ):
                    try:
                        await upsert_template(
                            db,
                            distributor_name=extraction.distributor_name,
                            mode=resolved_mode,
                            tax_mode=reconciliation.tax_mode,
                            has_pack_col=extraction.has_pack_col,
                            column_schema=extraction.column_schema,
                            column_anchors=extraction.column_anchors,
                            shop_id=shop_id,
                        )
                    except Exception as exc:
                        logger.warning("Template upsert failed: %s", exc)

                return self._reconciliation_to_draft(
                    req=req,
                    reconciliation=reconciliation,
                    engine_mode=route_result.engine_mode,
                    latency_ms=route_result.latency_ms,
                    template_hit=template_hit,
                    delta_paise=delta_paise,
                    voice_note=voice_note,
                    resolved_mode=resolved_mode,
                )

            # All cloud/HF providers unavailable or failed: surface explicit error
            # instead of silently showing hardcoded Mahalaxmi Distributors demo data.
            raise VyaparAppException(
                code="OCR_EXTRACTION_FAILED",
                status_code=503,
                message=(
                    route_result.error
                    or "Could not read distributor bill. Please retake a clearer photo or check OCR API settings."
                ),
            )

        # Explicit demo bill request only (used by automated regression tests)
        if req.demo_bill_id:
            t0 = time.monotonic()
            draft = self._parse_offline_kirana_bill(
                demo_bill_id=req.demo_bill_id,
                voice_correction=req.voice_correction,
            )
            draft.latency_ms = int((time.monotonic() - t0) * 1000)
            return draft

        raise VyaparAppException(
            code="OCR_IMAGE_REQUIRED",
            status_code=422,
            message="Please capture or upload a distributor bill image to scan.",
        )

    def _reconciliation_to_draft(
        self,
        *,
        req: OcrParseRequest,
        reconciliation: ReconciliationResult,
        engine_mode: ExtendedEngineMode,
        latency_ms: int,
        template_hit: bool,
        delta_paise: int,
        voice_note: Optional[str],
        resolved_mode: Optional[str] = None,
    ) -> OcrBillDraft:
        effective_mode = resolved_mode or infer_bill_mode(reconciliation, req.mode)
        items: List[OcrItem] = []
        for idx, rec_item in enumerate(reconciliation.items, start=1):
            parsed_meta = parse_medicine_pack_and_strength(
                sku_name=rec_item.sku_name,
                pack=rec_item.pack,
                raw_unit=rec_item.unit,
                mode=effective_mode,
            )
            items.append(
                OcrItem(
                    sku_id=f"SKU-OCR-{idx}",
                    sku_name=rec_item.sku_name or f"Item {idx}",
                    qty=float(rec_item.qty),
                    unit=parsed_meta["unit"],
                    base_unit=parsed_meta["base_unit"],
                    pack_unit=parsed_meta["pack_unit"],
                    pack=rec_item.pack,
                    pack_size=float(parsed_meta["pack_size"]),
                    price_basis_qty=int(parsed_meta["price_basis_qty"]),
                    strength=parsed_meta["strength"],
                    dosage_form=parsed_meta["dosage_form"],
                    mrp_paise=rec_item.mrp_paise if rec_item.mrp_paise > 0 else None,
                    cost_paise=rec_item.cost_paise,
                    profit_paise=rec_item.profit_paise if rec_item.mrp_paise > 0 else None,
                    margin_pct=float(rec_item.margin_pct) if rec_item.mrp_paise > 0 else None,
                    dis_pct=float(rec_item.dis_pct),
                    rate_paise=rec_item.rate_paise,
                    line_total_paise=rec_item.printed_amount_paise,
                    hsn_code=rec_item.hsn_code,
                    gst_rate_bps=rec_item.gst_rate_bps,
                    batch_no=rec_item.batch_no,
                    expiry_date=rec_item.expiry_date,
                    block_status=rec_item.block_status,
                    mismatch_reason=rec_item.mismatch_reason,
                    suggested_fix_paise=rec_item.suggested_fix_paise,
                    suggested_qty=float(rec_item.suggested_qty) if rec_item.suggested_qty is not None else None,
                    row_band=rec_item.row_band,
                    hinglish_aliases=list(getattr(rec_item, "hinglish_aliases", None) or []),
                )
            )

        total_paise = (
            reconciliation.grand_total_paise
            if reconciliation.grand_total_paise > 0
            else sum(it.line_total_paise for it in items)
        )

        return OcrBillDraft(
            invoice_no=reconciliation.invoice_no or "INV-OCR-001",
            distributor_name=reconciliation.distributor_name or "Unknown Distributor",
            buyer_name=reconciliation.buyer_name,
            gstin=reconciliation.gstin,
            invoice_date=reconciliation.invoice_date or self.reference_date,
            due_date=reconciliation.due_date,
            payment_mode=reconciliation.payment_mode,
            mode=effective_mode,
            engine_mode=engine_mode,
            items=items,
            total_paise=total_paise,
            delta_paise=delta_paise,
            voice_note=voice_note,
            latency_ms=latency_ms,
            template_hit=template_hit,
            tax_mode=reconciliation.tax_mode,
            round_off_paise=reconciliation.round_off_paise,
            wholesale_cost_total_paise=reconciliation.wholesale_cost_total_paise,
            total_mrp_value_paise=reconciliation.total_mrp_value_paise or None,
            expected_profit_paise=reconciliation.expected_profit_paise if reconciliation.total_mrp_value_paise > 0 else None,
            gst_slabs_summary=[
                slab.model_dump(mode="json") for slab in reconciliation.gst_slabs_summary
            ],
            reconciliation_passed=reconciliation.reconciliation_passed,
        )

    def _parse_offline_kirana_bill(
        self,
        demo_bill_id: str,
        voice_correction: Optional[str] = None,
        engine_mode_override: Optional[ExtendedEngineMode] = None,
        latency_ms: int = 0,
    ) -> OcrBillDraft:
        """
        Deterministic Kirana distributor bill INV-8821:
        Mahalaxmi Distributors, dated 2026-11-23.
        Line 1: Fortune Sarso Tel 1L, 2 Peti @ 156000 paise = 312000 paise (Rs 3,120)
        Line 2: Parle-G 80g, 10 Peti @ 24000 paise = 240000 paise (Rs 2,400)
        Initial Total = 552000 paise (Rs 5,520).
        """
        has_key = bool(self.api_key or settings.GEMINI_API_KEY)
        engine_mode: ExtendedEngineMode = engine_mode_override or (
            "cloud" if has_key else "offline_fallback"
        )

        sarso_rate_paise = 156000
        sarso_qty = 2
        sarso_total_paise = sarso_qty * sarso_rate_paise

        parle_rate_paise = 24000
        base_parle_qty = 10
        corrected_parle_qty = base_parle_qty
        voice_note: Optional[str] = None

        if voice_correction:
            vc_lower = voice_correction.lower()
            if "8" in vc_lower or "aath" in vc_lower or "eight" in vc_lower:
                corrected_parle_qty = 8
            else:
                m = re.search(r"\b(\d+)\b", vc_lower)
                if m:
                    corrected_parle_qty = int(m.group(1))

            if corrected_parle_qty != base_parle_qty:
                delta_qty = corrected_parle_qty - base_parle_qty
                delta_paise_calc = delta_qty * parle_rate_paise
                delta_rs = delta_paise_calc // 100
                prefix = f"-Rs {abs(delta_rs)}" if delta_rs < 0 else f"+Rs {delta_rs}"
                voice_note = (
                    f"Parle-G 80g corrected from {base_parle_qty} Peti to "
                    f"{corrected_parle_qty} Peti via Hinglish voice edit ({prefix})"
                )

        parle_total_paise = corrected_parle_qty * parle_rate_paise
        total_paise = sarso_total_paise + parle_total_paise
        delta_paise = (corrected_parle_qty - base_parle_qty) * parle_rate_paise

        items = [
            OcrItem(
                sku_id="SKU-KIR-004",
                sku_name="Sarso Tel 1L",
                qty=float(sarso_qty),
                unit="peti",
                pack_unit="peti",
                rate_paise=sarso_rate_paise,
                line_total_paise=sarso_total_paise,
                hsn_code="1514",
                gst_rate_bps=500,
                batch_no="ST-991",
                expiry_date="2027-09-30",
            ),
            OcrItem(
                sku_id="SKU-KIR-005",
                sku_name="Parle-G 80g",
                qty=float(corrected_parle_qty),
                unit="peti",
                pack_unit="peti",
                rate_paise=parle_rate_paise,
                line_total_paise=parle_total_paise,
                hsn_code="1905",
                gst_rate_bps=500,
                batch_no="PG-2609",
                expiry_date="2027-05-31",
            ),
        ]

        return OcrBillDraft(
            invoice_no=demo_bill_id or "INV-8821",
            distributor_name="Mahalaxmi Distributors",
            invoice_date="2026-11-23",
            mode="kirana",
            engine_mode=engine_mode,
            items=items,
            total_paise=total_paise,
            delta_paise=delta_paise,
            voice_note=voice_note,
            latency_ms=latency_ms,
            template_hit=False,
            tax_mode="exclusive",
            round_off_paise=0,
            gst_slabs_summary=[],
            reconciliation_passed=True,
        )


ocr_service = OcrVisionService()
