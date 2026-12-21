"""
Cross-check tests for zero-external-API voice recognition algorithms:
- Devanagari Hindi script transliteration & parsing
- Attached units (5kg, 2L, 15m)
- Compound Indian fractions (sawa do, paune do, sadhe teen)
- Unnamed udhaar (must NOT invent Raju Sharma)
- VoiceAiService offline engine_mode accuracy
"""

import pytest
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.services.voice_ai_service import VoiceAiService, VoiceParseRequest


@pytest.fixture
def parser():
    return HinglishParser()


def test_devanagari_kirana_multi_item_and_khata(parser):
    res = parser.parse_command("20 वाला नारियल तेल, पाव चीनी, राजू के खाते में", mode="kirana")
    assert len(res.deltas) == 2
    assert res.deltas[0].sku_id == "SKU-KIR-001"
    assert res.deltas[1].sku_id == "SKU-KIR-002"
    assert res.deltas[1].qty_input == 0.25
    assert res.deltas[1].qty_base == 250.0
    assert res.customer_name == "Raju Sharma"
    assert res.payment_mode == "udhaar"


def test_devanagari_numbers_and_attached_units(parser):
    res = parser.parse_command("दो किलो चीनी", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-KIR-002"
    assert res.deltas[0].qty_input == 2.0
    assert res.deltas[0].qty_base == 2000.0

    res2 = parser.parse_command("5kg chini", mode="kirana")
    assert len(res2.deltas) == 1
    assert res2.deltas[0].sku_id == "SKU-KIR-002"
    assert res2.deltas[0].qty_input == 5.0
    assert res2.deltas[0].qty_base == 5000.0


def test_compound_indian_fractions(parser):
    res = parser.parse_command("sawa do kilo chini", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-KIR-002"
    assert res.deltas[0].qty_input == 2.25
    assert res.deltas[0].qty_base == 2250.0

    res2 = parser.parse_command("paune do kilo chini", mode="kirana")
    assert len(res2.deltas) == 1
    assert res2.deltas[0].qty_input == 1.75


def test_unnamed_udhaar_does_not_invent_raju(parser):
    res = parser.parse_command("1kg chini udhaar", mode="kirana")
    assert res.payment_mode == "udhaar"
    assert res.customer_name is None


def test_english_numbers_and_cross_mode_fallback(parser):
    res = parser.parse_command("add two calpol 625", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-MED-002"
    assert res.deltas[0].qty_input == 2.0


def test_empty_store_inventory_rejects_items():
    empty_parser = HinglishParser(catalog=[], allow_empty=True)
    res = empty_parser.parse_command("do kilo chini jodo", mode="kirana")
    assert len(res.deltas) == 0
    assert "inventory" in (res.tts_reply_hi or "").lower()


@pytest.mark.asyncio
async def test_voice_ai_service_reports_offline_without_asr_call(monkeypatch):
    from apps.api.app.core import config
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "dummy-key")
    svc = VoiceAiService()
    res = await svc.parse_voice(VoiceParseRequest(mode="kirana", transcript="2 parle g"))
    assert res.engine_mode in ("web_speech", "browser_web_speech", "offline_fallback")
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-KIR-005"
    assert res.deltas[0].qty_input == 2.0
