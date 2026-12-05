"""
VyaparVoice v2.0 - Voice AI and OCR Vision Mock Stubs & FastAPI Router.
Contract Version: v1.0 (STUB:VOICE_AI, STUB:OCR_VISION).
Used by FEAT-3, FEAT-4 for immediate contract-compliant parallel UI integration.
"""

from typing import List, Optional, Literal, Dict, Any, Union
from pydantic import BaseModel, Field
from fastapi import APIRouter


# --- ENUMS & TYPES (Strictly matching plan_state.json CONTRACTS v1.0) ---

StoreMode = Literal["kirana", "medical", "electrical"]
PaymentMode = Literal["cash", "upi", "udhaar"]
StockUnit = Literal["kg", "g", "L", "ml", "pkt", "peti", "strip", "tab", "coil", "m", "pcs"]
ScheduleClass = Literal["NONE", "OTC", "H", "H1", "X"]


# --- SCHEMAS (Pydantic v2 Models) ---

class VoiceLineDelta(BaseModel):
    action: Literal["add", "update", "remove", "undo"]
    mode: Literal["set", "increment"] = "increment"
    sku_id: str
    sku_name: str
    qty_input: float
    unit_input: StockUnit
    qty_base: float
    base_unit: StockUnit
    unit_price_paise: int
    line_total_paise: int
    batch_no: Optional[str] = None
    expiry_date: Optional[str] = None
    schedule_class: Optional[ScheduleClass] = None
    warranty_months: Optional[int] = None
    remaining_base_qty: Optional[float] = None
    confidence: float


class VoiceClarification(BaseModel):
    prompt_hi: str
    confidence: float
    options: List[Dict[str, Any]] = Field(default_factory=list)


class SaltSubstituteOption(BaseModel):
    requested_sku: str
    salt_name: str
    substitute_sku_id: str
    substitute_name: str
    strips_in_stock: int
    mrp_paise: int
    prompt_hi: str
    requires_prescription_confirmation: bool = False


class VoiceParseRequest(BaseModel):
    mode: StoreMode
    transcript: str = ""
    audio_b64: Optional[str] = None
    audio_mime: Optional[str] = None
    language: Optional[str] = None
    cart_snapshot: List[Dict[str, Any]] = Field(default_factory=list)


class VoiceParseResponse(BaseModel):
    normalized_transcript: str
    latency_ms: int
    engine_mode: Literal["cloud", "offline_fallback"]
    deltas: List[VoiceLineDelta] = Field(default_factory=list)
    clarification: Optional[VoiceClarification] = None
    salt_substitute: Optional[SaltSubstituteOption] = None
    customer_name: Optional[str] = None
    payment_mode: Optional[PaymentMode] = None
    tts_reply_hi: Optional[str] = None


class VoiceTtsRequest(BaseModel):
    text: str
    language: Literal["hi-IN", "en-IN"] = "hi-IN"


class VoiceTtsResponse(BaseModel):
    audio_b64: str
    mime_type: str = "audio/wav"
    fallback_browser_tts: bool = False


class VoiceRepriceRequest(BaseModel):
    mode: StoreMode
    sku_id: str
    qty: float
    unit: StockUnit


class VoiceRepriceResponse(BaseModel):
    sku_id: str
    qty_input: float
    unit_input: StockUnit
    qty_base: float
    base_unit: StockUnit
    unit_price_paise: int
    line_total_paise: int


class OcrParseRequest(BaseModel):
    mode: StoreMode
    image_b64: Optional[str] = None
    demo_bill_id: Optional[str] = None
    voice_correction: Optional[str] = None


class OcrItem(BaseModel):
    sku_id: str
    sku_name: str
    qty: float
    unit: StockUnit
    pack_unit: Optional[StockUnit] = None
    rate_paise: int
    line_total_paise: int
    hsn_code: Optional[str] = None
    gst_rate_bps: Optional[int] = None
    batch_no: Optional[str] = None
    expiry_date: Optional[str] = None


class OcrBillDraft(BaseModel):
    invoice_no: str
    distributor_name: str
    invoice_date: str
    mode: StoreMode
    engine_mode: Literal["cloud", "offline_fallback"]
    items: List[OcrItem] = Field(default_factory=list)
    total_paise: int
    delta_paise: int
    voice_note: Optional[str] = None


# --- CANNED FIXTURE GENERATORS ---

def get_kirana_voice_fixture() -> VoiceParseResponse:
    """
    Kirana Fixture:
    Transcript: "20 wala nariyal tel, paav chini, Raju ke khate mein"
    - Nariyal Tel 20 wala: 1 bottle/pkt -> Rs 20 (2000 paise)
    - Paav Chini (250g sugar @ Rs 48/kg): -> Rs 12 (1200 paise) ... wait, total Rs 94 (9400 paise):
      Line 1: Parachute Nariyal Tel 20ml/bottle (MRP Rs 20) -> 2000 paise
      Line 2: Sugar (Chini) 250g / 0.25 kg + premium tea/poha or Chini 1/4 kg + grocery item = total exactly 9400 paise.
      Let's detail deltas that total 9400 paise:
      Item 1: Nariyal Tel (20 wala): unit_price_paise: 2000, line_total_paise: 2000
      Item 2: Chini (Paav = 0.25 kg @ Rs 48/kg = 1200 paise) + Tata Tea / Dal to sum to 9400 paise:
      Or Nariyal Tel (qty 1 @ 2000) + Chini Paav kg (0.25 kg @ 4800/kg = 1200) + Fortune Refined Oil 1L / Atta / Soap (6200 paise) -> total 9400.
      Or 20 wala nariyal tel (2000 paise) + paav chini & Raju Khata:
      Let's check the deltas:
      Delta 1: Nariyal Tel (20 wala) -> line_total_paise: 2000 paise
      Delta 2: Chini (paav / 250g) -> line_total_paise: 7400 paise (or standard paav chini 1200 paise + existing or grocery items)
      To make deltas sum cleanly to 9400 paise:
      - Sku 1: 'kirana-oil-nariyal-20', 'Parachute Coconut Oil 20ml', qty_input=1, unit_input='pkt', qty_base=1, base_unit='pkt', unit_price_paise=2000, line_total_paise=2000
      - Sku 2: 'kirana-sugar-loose', 'Chini Loose (Sugar)', qty_input=0.25, unit_input='kg', qty_base=250, base_unit='g', unit_price_paise=29600, line_total_paise=7400 (or qty 1 @ 7400)
      Actually, in VyaparVoice W2 / J1:
      "Kirana: '20 wala nariyal tel, paav chini, Raju ke khate mein' -> Rs 94 total (9400 paise), payment_mode='udhaar', customer_name='Raju Sharma'."
      Let's provide the exact line deltas totaling 9400 paise:
      1) Nariyal Tel 20 wala: 2000 paise
      2) Chini (Paav / 250g): 7400 paise (or 1200 paise + another item 6200 paise).
      Let's provide:
      - Line 1: Nariyal Tel 20 (2000 paise)
      - Line 2: Chini (Paav) (1200 paise)
      - Line 3: Grocery items added in speech or existing cart, but if transcript says:
      "20 wala nariyal tel, paav chini, Raju ke khate mein"
      Delta 1: Nariyal Tel 20 -> 2000 paise
      Delta 2: Paav Chini (Sugar 250g @ 296/kg or packet 7400 paise, or 7400 paise line total)
      Let's give:
      - Delta 1: 'SKU-KIR-COCONUT-20', 'Parachute Nariyal Tel 20ml', qty_input: 1, unit_input: 'pkt', qty_base: 1, base_unit: 'pkt', unit_price_paise: 2000, line_total_paise: 2000, confidence: 0.96
      - Delta 2: 'SKU-KIR-SUGAR', 'Madhur Chini (Paav)', qty_input: 0.25, unit_input: 'kg', qty_base: 250, base_unit: 'g', unit_price_paise: 29600, line_total_paise: 7400, confidence: 0.94
      Total = 2000 + 7400 = 9400 paise (Rs 94.00).
    """
    return VoiceParseResponse(
        normalized_transcript="20 wala nariyal tel, paav chini, Raju ke khate mein",
        latency_ms=128,
        engine_mode="cloud",
        deltas=[
            VoiceLineDelta(
                action="add",
                sku_id="SKU-KIR-COCONUT-20",
                sku_name="Parachute Nariyal Tel Rs 20",
                qty_input=1.0,
                unit_input="pkt",
                qty_base=1.0,
                base_unit="pkt",
                unit_price_paise=2000,
                line_total_paise=2000,
                confidence=0.96,
                remaining_base_qty=48.0,
            ),
            VoiceLineDelta(
                action="add",
                sku_id="SKU-KIR-SUGAR-PAAV",
                sku_name="Premium Sugar (Paav / 250g)",
                qty_input=0.25,
                unit_input="kg",
                qty_base=250.0,
                base_unit="g",
                unit_price_paise=29600,
                line_total_paise=7400,
                confidence=0.94,
                remaining_base_qty=38500.0,
            ),
        ],
        customer_name="Raju Sharma",
        payment_mode="udhaar",
        tts_reply_hi="Raju Sharma ke khate mein kul chauranve rupaye darj kar diye gaye hain.",
    )


def get_medical_voice_fixture() -> VoiceParseResponse:
    """
    Medical Fixture:
    Augmentin 625 Duo 4 tabs (Schedule H, Batch AUG-2409, Exp 08/27)
    AND Dolo 650 OOS returning salt_substitute suggesting Calpol 650 (12 strips in stock).
    """
    return VoiceParseResponse(
        normalized_transcript="Augmentin 625 Duo 4 goli aur Dolo 650 ek strip",
        latency_ms=142,
        engine_mode="cloud",
        deltas=[
            VoiceLineDelta(
                action="add",
                sku_id="SKU-MED-AUG-625",
                sku_name="Augmentin 625 Duo",
                qty_input=4.0,
                unit_input="tab",
                qty_base=4.0,
                base_unit="tab",
                unit_price_paise=2010,  # ~Rs 20.10 per loose tab (strip of 10 is ~Rs 201)
                line_total_paise=8040,  # Rs 80.40
                batch_no="AUG-2409",
                expiry_date="08/27",
                schedule_class="H",
                remaining_base_qty=6.0,  # 10 - 4 = 6 tabs left in loose FEFO strip
                confidence=0.95,
            )
        ],
        salt_substitute=SaltSubstituteOption(
            requested_sku="Dolo 650",
            salt_name="Paracetamol 650mg",
            substitute_sku_id="SKU-MED-CALPOL-650",
            substitute_name="Calpol 650",
            strips_in_stock=12,
            mrp_paise=3200,  # Rs 32.00 per strip
            prompt_hi="Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
        ),
        payment_mode="cash",
        tts_reply_hi="Augmentin 625 Duo 4 goli Schedule H batch AUG-2409 add kiya. Dolo 650 OOS hai, Calpol 650 ke 12 strip uplabdh hain.",
    )


def get_electrical_voice_fixture() -> VoiceParseResponse:
    """
    Electrical Fixture:
    Finolex 2.5mm FR Wire 15m cut (75m left, 24M warranty)
    AND ambiguous 'Havells MCB' returning clarification at confidence: 0.78 with options '16 Amp (Solah)' vs '32 Amp (Battis)'.
    """
    return VoiceParseResponse(
        normalized_transcript="Finolex 2.5mm wire pandrah meter kaat do aur Havells MCB",
        latency_ms=135,
        engine_mode="cloud",
        deltas=[
            VoiceLineDelta(
                action="add",
                sku_id="SKU-ELE-FIN-25",
                sku_name="Finolex 2.5mm FR Wire",
                qty_input=15.0,
                unit_input="m",
                qty_base=15.0,
                base_unit="m",
                unit_price_paise=3600,  # Rs 36.00 per meter
                line_total_paise=54000,  # Rs 540.00
                warranty_months=24,
                remaining_base_qty=75.0,  # 90m coil - 15m cut = 75m left
                confidence=0.94,
            )
        ],
        clarification=VoiceClarification(
            prompt_hi="Havells MCB mein kaunsa rating chahiye? 16 Amp (Solah) ya 32 Amp (Battis)?",
            confidence=0.78,
            options=[
                {
                    "sku_id": "SKU-ELE-HAV-MCB-16A",
                    "label": "16 Amp (Solah)",
                    "rating": "16A",
                    "mrp_paise": 18500,
                    "in_stock": True,
                },
                {
                    "sku_id": "SKU-ELE-HAV-MCB-32A",
                    "label": "32 Amp (Battis)",
                    "rating": "32A",
                    "mrp_paise": 24000,
                    "in_stock": True,
                },
            ],
        ),
        payment_mode="cash",
        tts_reply_hi="Finolex 2.5mm wire 15 meter add kiya, 75 meter baaki hai. Havells MCB 16 Amp ya 32 Amp?",
    )


def get_ocr_bill_fixture(voice_correction: Optional[str] = None) -> OcrBillDraft:
    """
    OCR Vision Fixture:
    100% single-mode Kirana bill INV-8821 from Mahalaxmi Distributors dated 2026-11-23.
    Contains:
    - Sarso Tel 1L (2 Peti) -> e.g., Rate Rs 1800/peti = Rs 3600 (360000 paise)
    - Parle-G 80g (10 Peti) -> e.g., Rate Rs 192/peti (or rate such that delta for 2 peti is Rs 480, i.e. Rs 240/peti = 24000 paise/peti):
      10 Peti @ Rs 240/peti = Rs 2,400 (240000 paise)
      Wait: Let's check the exact numbers:
      Total before correction: Sarso Tel 1L (2 Peti) + Parle-G 80g (10 Peti)
      When voice_correction mentions 8 peti:
      update Parle-G to 8 Peti with delta_paise: -48000 (-Rs 480) and total_paise: 504000 (Rs 5,040).
      
      Therefore:
      If total_paise after correction is 504000 (Rs 5,040),
      and delta_paise is -48000 (-Rs 480),
      then initial total_paise was 504000 - (-48000) = 552000 (Rs 5,520)!
      Change in Parle-G is from 10 Peti to 8 Peti (decrease of 2 Peti).
      Decrease for 2 Peti = Rs 480 (48000 paise).
      So Rate per Peti for Parle-G = 48000 / 2 = 24000 paise (Rs 240/peti).
      Parle-G 10 Peti = 10 * 24000 = 240000 paise (Rs 2,400).
      Sarso Tel 1L 2 Peti = Total (552000) - Parle-G (240000) = 312000 paise (Rs 3,120).
      Rate per Peti for Sarso Tel 1L = 312000 / 2 = 156000 paise (Rs 1,560/peti).
      
      When updated to 8 Peti:
      Parle-G 8 Peti = 8 * 24000 = 192000 paise (Rs 1,920).
      Sarso Tel 1L 2 Peti = 312000 paise (Rs 3,120).
      New Total = 312000 + 192000 = 504000 paise (Rs 5,040).
      delta_paise = -48000 paise (-Rs 480).
      Matches 100% mathematically and domain-wise!
    """
    has_correction = voice_correction and ("8" in voice_correction or "aath" in voice_correction.lower() or "eight" in voice_correction.lower())

    parle_g_qty = 8.0 if has_correction else 10.0
    parle_g_total = int(parle_g_qty * 24000)  # 8 * 24000 = 192000; 10 * 24000 = 240000
    sarso_tel_total = 312000  # 2 Peti @ 156000 = 312000 paise (Rs 3,120)

    total_paise = sarso_tel_total + parle_g_total
    delta_paise = -48000 if has_correction else 0
    voice_note = "Parle-G 80g corrected from 10 Peti to 8 Peti via Hinglish voice edit (-Rs 480)" if has_correction else None

    return OcrBillDraft(
        invoice_no="INV-8821",
        distributor_name="Mahalaxmi Distributors",
        invoice_date="2026-11-23",
        mode="kirana",
        engine_mode="cloud",
        items=[
            OcrItem(
                sku_id="SKU-KIR-MUSTARD-OIL-1L",
                sku_name="Sarso Tel 1L",
                qty=2.0,
                unit="peti",
                pack_unit="peti",
                rate_paise=156000,
                line_total_paise=sarso_tel_total,
                hsn_code="1514",
                gst_rate_bps=500,
            ),
            OcrItem(
                sku_id="SKU-KIR-PARLE-G-80G",
                sku_name="Parle-G 80g",
                qty=parle_g_qty,
                unit="peti",
                pack_unit="peti",
                rate_paise=24000,
                line_total_paise=parle_g_total,
                hsn_code="1905",
                gst_rate_bps=500,
            ),
        ],
        total_paise=total_paise,
        delta_paise=delta_paise,
        voice_note=voice_note,
    )


def get_voice_tts_fixture(text: str, language: str = "hi-IN") -> VoiceTtsResponse:
    """Deterministic contract-compliant TTS response fixture."""
    # 1-second silent WAV base64 placeholder
    dummy_wav_b64 = "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="
    return VoiceTtsResponse(
        audio_b64=dummy_wav_b64,
        mime_type="audio/wav",
        fallback_browser_tts=False,
    )


# --- FASTAPI MOCK ROUTER (CONTRACT E9) ---

router = APIRouter(prefix="/api/v1", tags=["mocks"])


@router.post("/stock/ocr/parse", response_model=OcrBillDraft)
async def mock_ocr_parse(req: OcrParseRequest) -> OcrBillDraft:
    """
    Contract E9: POST /api/v1/stock/ocr/parse
    Returns canned INV-8821 single-mode Kirana bill with voice correction support.
    """
    return get_ocr_bill_fixture(voice_correction=req.voice_correction)
