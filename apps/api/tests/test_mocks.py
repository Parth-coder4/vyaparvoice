"""
Unit and integration tests for VyaparVoice Voice AI and OCR Vision mock fixtures & endpoints.
Validates Pydantic schema contracts, exact paise values, domain rules, and error handling.
"""

import pytest
from httpx import AsyncClient, ASGITransport
from apps.api.app.main import app
from apps.api.app.mocks.voice_ocr_stubs import (
    get_kirana_voice_fixture,
    get_medical_voice_fixture,
    get_electrical_voice_fixture,
    get_ocr_bill_fixture,
    get_voice_tts_fixture,
    VoiceParseResponse,
    VoiceTtsResponse,
    OcrBillDraft,
    router as mock_router,
)


@pytest.fixture
def anyio_backend():
    return "asyncio"


# --- FIXTURE UNIT TESTS ---

def test_kirana_voice_fixture():
    """Verify Kirana Voice Parse fixture contract & exact paise math."""
    res = get_kirana_voice_fixture()
    assert isinstance(res, VoiceParseResponse)
    assert res.customer_name == "Raju Sharma"
    assert res.payment_mode == "udhaar"
    assert res.engine_mode == "cloud"
    assert len(res.deltas) == 2

    # Check exact paise total = 9400 (Rs 94)
    total_paise = sum(d.line_total_paise for d in res.deltas)
    assert total_paise == 9400

    delta1, delta2 = res.deltas
    assert delta1.sku_name == "Parachute Nariyal Tel Rs 20"
    assert delta1.line_total_paise == 2000
    assert delta2.line_total_paise == 7400
    assert delta2.unit_input == "kg"
    assert delta2.qty_base == 250.0
    assert delta2.base_unit == "g"


def test_medical_voice_fixture():
    """Verify Medical Voice Parse fixture with Schedule H & Salt Substitute."""
    res = get_medical_voice_fixture()
    assert isinstance(res, VoiceParseResponse)
    assert res.payment_mode == "cash"
    assert len(res.deltas) == 1

    delta = res.deltas[0]
    assert "Augmentin" in delta.sku_name
    assert delta.qty_input == 4.0
    assert delta.unit_input == "tab"
    assert delta.schedule_class == "H"
    assert delta.batch_no == "AUG-2409"
    assert delta.expiry_date == "08/27"
    assert delta.remaining_base_qty == 6.0

    # Salt substitute check for Dolo 650 -> Calpol 650
    assert res.salt_substitute is not None
    assert res.salt_substitute.requested_sku == "Dolo 650"
    assert res.salt_substitute.substitute_name == "Calpol 650"
    assert res.salt_substitute.strips_in_stock == 12
    assert res.salt_substitute.mrp_paise == 3200


def test_electrical_voice_fixture():
    """Verify Electrical Voice Parse fixture with Wire cutting & MCB 2PC clarification."""
    res = get_electrical_voice_fixture()
    assert isinstance(res, VoiceParseResponse)
    assert len(res.deltas) == 1

    delta = res.deltas[0]
    assert "Finolex" in delta.sku_name
    assert delta.qty_input == 15.0
    assert delta.unit_input == "m"
    assert delta.remaining_base_qty == 75.0
    assert delta.warranty_months == 24
    assert delta.line_total_paise == 54000  # Rs 540.00

    # Clarification check
    assert res.clarification is not None
    assert res.clarification.confidence == 0.78
    options = res.clarification.options
    assert len(options) == 2
    labels = [opt["label"] for opt in options]
    assert "16 Amp (Solah)" in labels
    assert "32 Amp (Battis)" in labels


def test_ocr_bill_fixture_without_correction():
    """Verify OCR initial bill INV-8821 from Mahalaxmi Distributors."""
    bill = get_ocr_bill_fixture(voice_correction=None)
    assert isinstance(bill, OcrBillDraft)
    assert bill.invoice_no == "INV-8821"
    assert bill.distributor_name == "Mahalaxmi Distributors"
    assert bill.invoice_date == "2026-11-23"
    assert bill.mode == "kirana"
    assert len(bill.items) == 2

    # Sarso Tel 1L (2 Peti) + Parle-G 80g (10 Peti)
    sarso = next(item for item in bill.items if "Sarso" in item.sku_name)
    assert sarso.qty == 2.0
    assert sarso.unit == "peti"
    assert sarso.line_total_paise == 312000

    parle = next(item for item in bill.items if "Parle-G" in item.sku_name)
    assert parle.qty == 10.0
    assert parle.unit == "peti"
    assert parle.line_total_paise == 240000

    # Initial Total: 312000 + 240000 = 552000 (Rs 5,520)
    assert bill.total_paise == 552000
    assert bill.delta_paise == 0
    assert bill.voice_note is None


def test_ocr_bill_fixture_with_voice_correction():
    """Verify OCR bill updated to 8 Peti via voice correction with delta -Rs 480 and total Rs 5,040."""
    bill = get_ocr_bill_fixture(voice_correction="Parle-G 10 peti nahi, aath (8) peti aayi hai")
    assert isinstance(bill, OcrBillDraft)
    assert bill.invoice_no == "INV-8821"
    assert len(bill.items) == 2

    parle = next(item for item in bill.items if "Parle-G" in item.sku_name)
    assert parle.qty == 8.0
    assert parle.line_total_paise == 192000

    # Total: 312000 + 192000 = 504000 paise (Rs 5,040)
    assert bill.total_paise == 504000
    # Delta: -48000 paise (-Rs 480)
    assert bill.delta_paise == -48000
    assert bill.voice_note is not None
    assert "-Rs 480" in bill.voice_note or "8 Peti" in bill.voice_note


def test_voice_tts_fixture():
    """Verify Voice TTS canned fixture."""
    tts = get_voice_tts_fixture(text="Namaste VyaparVoice", language="hi-IN")
    assert isinstance(tts, VoiceTtsResponse)
    assert len(tts.audio_b64) > 0
    assert tts.mime_type == "audio/wav"
    assert tts.fallback_browser_tts is False


# --- FASTAPI ROUTER ENDPOINT TESTS ---

@pytest.mark.asyncio
async def test_api_voice_parse_kirana():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "kirana",
                "transcript": "20 wala nariyal tel, paav chini, Raju ke khate mein",
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["customer_name"] == "Raju Sharma"
        assert data["payment_mode"] == "udhaar"
        assert sum(d["line_total_paise"] for d in data["deltas"]) == 9400


@pytest.mark.asyncio
async def test_api_voice_parse_medical():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "medical",
                "transcript": "Augmentin 625 Duo 4 tabs aur Dolo 650",
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["deltas"][0]["schedule_class"] == "H"
        assert data["deltas"][0]["batch_no"] == "AUG-2409"
        assert data["deltas"][0]["expiry_date"] == "08/27"
        assert data["salt_substitute"]["substitute_name"] == "Calpol 650"
        assert data["salt_substitute"]["strips_in_stock"] == 12


@pytest.mark.asyncio
async def test_api_voice_parse_electrical():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "electrical",
                "transcript": "Finolex 2.5mm wire 15m and Havells MCB",
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["deltas"][0]["remaining_base_qty"] == 75.0
        assert data["deltas"][0]["warranty_months"] == 24
        assert data["clarification"]["confidence"] == 0.78
        assert len(data["clarification"]["options"]) == 2


@pytest.mark.asyncio
async def test_api_voice_tts():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/v1/voice/tts",
            json={"text": "Raju Sharma ke khate mein kul chauranve rupaye darj hain.", "language": "hi-IN"},
        )
        assert res.status_code == 200
        data = res.json()
        assert "audio_b64" in data
        assert data["mime_type"] == "audio/wav"


@pytest.mark.asyncio
async def test_api_stock_ocr_parse_initial_and_corrected():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Initial scan without voice correction
        res1 = await client.post(
            "/api/v1/stock/ocr/parse",
            json={"mode": "kirana", "demo_bill_id": "INV-8821"},
        )
        assert res1.status_code == 200
        data1 = res1.json()
        assert data1["invoice_no"] == "INV-8821"
        assert data1["distributor_name"] == "Mahalaxmi Distributors"
        assert data1["invoice_date"] == "2026-11-23"
        assert data1["total_paise"] == 552000
        assert data1["delta_paise"] == 0

        # Voice corrected scan (8 Peti)
        res2 = await client.post(
            "/api/v1/stock/ocr/parse",
            json={
                "mode": "kirana",
                "demo_bill_id": "INV-8821",
                "voice_correction": "Parle-G 10 peti nahi 8 peti aayi hai",
            },
        )
        assert res2.status_code == 200
        data2 = res2.json()
        assert data2["total_paise"] == 504000
        assert data2["delta_paise"] == -48000
        parle = next(item for item in data2["items"] if "Parle-G" in item["sku_name"])
        assert parle["qty"] == 8.0
