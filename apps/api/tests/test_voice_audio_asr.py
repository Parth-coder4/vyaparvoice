"""
Unit and integration tests for mobile/cross-browser audio ASR fallback and
Devanagari Whisper transcript matching across kirana, medical, and electrical modes.
"""

import base64
from types import SimpleNamespace
import pytest
from httpx import ASGITransport, AsyncClient

from apps.api.app.core import config
from apps.api.app.main import app
from apps.api.app.mocks.voice_ocr_stubs import VoiceParseRequest
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.services.phonetic_matcher import PhoneticMatcher
from apps.api.app.services.voice_ai_service import VoiceAiService


SAMPLE_AUDIO_BYTES = b"WEBM\x00\x01\x02\x03" * 256  # 2048 bytes (> 1.5 KB pre-ASR gate)
SAMPLE_AUDIO_B64 = base64.b64encode(SAMPLE_AUDIO_BYTES).decode("ascii")


class _DummyAsyncClient:
    """Captures httpx.AsyncClient arguments and post() payloads for verification."""

    recorded_calls = []
    next_response = None
    next_exc = None

    def __init__(self, *args, **kwargs):
        self.timeout = kwargs.get("timeout")

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def post(self, url, headers=None, files=None, data=None):
        _DummyAsyncClient.recorded_calls.append(
            {
                "timeout": self.timeout,
                "url": url,
                "headers": headers,
                "files": files,
                "data": data,
            }
        )
        if _DummyAsyncClient.next_exc is not None:
            raise _DummyAsyncClient.next_exc
        return _DummyAsyncClient.next_response


@pytest.mark.parametrize(
    "audio_mime,expected_filename,expected_ct",
    [
        ("audio/webm", "audio.webm", "audio/webm"),
        ("audio/webm;codecs=opus", "audio.webm", "audio/webm"),
        ("video/webm", "audio.webm", "audio/webm"),
        ("audio/mp4", "audio.mp4", "audio/mp4"),
        ("audio/mp4;codecs=mp4a.40.2", "audio.mp4", "audio/mp4"),
        ("video/mp4", "audio.mp4", "audio/mp4"),
        ("audio/m4a", "audio.m4a", "audio/mp4"),
        ("audio/x-m4a", "audio.m4a", "audio/mp4"),
        ("audio/mp4a-latm", "audio.m4a", "audio/mp4"),
        ("audio/aac", "audio.aac", "audio/aac"),
        ("audio/ogg", "audio.ogg", "audio/ogg"),
        ("audio/ogg;codecs=opus", "audio.ogg", "audio/ogg"),
        ("audio/mpeg", "audio.mp3", "audio/mpeg"),
        ("audio/mpga", "audio.mpga", "audio/mpeg"),
        ("audio/flac", "audio.flac", "audio/flac"),
        ("audio/wav", "audio.wav", "audio/wav"),
        ("audio/x-wav", "audio.wav", "audio/wav"),
    ],
)
@pytest.mark.asyncio
async def test_transcribe_audio_groq_mime_mapping_and_timeout(
    monkeypatch, audio_mime, expected_filename, expected_ct
):
    _DummyAsyncClient.recorded_calls = []
    _DummyAsyncClient.next_exc = None
    _DummyAsyncClient.next_response = SimpleNamespace(
        status_code=200,
        json=lambda: {"text": "  2 parle g  "},
        text='{"text": "  2 parle g  "}',
    )
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    monkeypatch.setattr("apps.api.app.services.voice_ai_service.httpx.AsyncClient", _DummyAsyncClient)

    svc = VoiceAiService()
    res = await svc.parse_voice(
        VoiceParseRequest(
            mode="kirana",
            audio_b64=SAMPLE_AUDIO_B64,
            audio_mime=audio_mime,
            language="hi-IN",
        )
    )

    assert len(_DummyAsyncClient.recorded_calls) == 1
    call = _DummyAsyncClient.recorded_calls[0]
    assert call["timeout"] == 15.0
    filename, audio_bytes, content_type = call["files"]["file"]
    assert filename == expected_filename
    assert content_type == expected_ct
    assert audio_bytes == base64.b64decode(SAMPLE_AUDIO_B64)
    # Romanized Hinglish mode omits `language` and injects a dynamic SKU prompt primer
    assert "language" not in call["data"]
    assert call["data"]["temperature"] == "0.0"
    assert "prompt" in call["data"] and len(call["data"]["prompt"]) > 0
    assert res.engine_mode == "groq_hinglish"
    assert res.normalized_transcript == "2 parle g"
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-KIR-005"
    assert res.deltas[0].qty_input == 2.0


@pytest.mark.asyncio
async def test_transcribe_audio_strips_data_uri_and_normalizes_language(monkeypatch):
    _DummyAsyncClient.recorded_calls = []
    _DummyAsyncClient.next_exc = None
    _DummyAsyncClient.next_response = SimpleNamespace(
        status_code=200,
        json=lambda: {"text": "1kg chini"},
        text='{"text": "1kg chini"}',
    )
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    monkeypatch.setattr("apps.api.app.services.voice_ai_service.httpx.AsyncClient", _DummyAsyncClient)

    svc = VoiceAiService()
    data_uri = f"data:audio/ogg;codecs=opus;base64,{SAMPLE_AUDIO_B64}"
    res = await svc.parse_voice(
        VoiceParseRequest(
            mode="kirana",
            audio_b64=data_uri,
            language="en-IN",
        )
    )

    call = _DummyAsyncClient.recorded_calls[0]
    filename, audio_bytes, content_type = call["files"]["file"]
    assert filename == "audio.ogg"
    assert content_type == "audio/ogg"
    assert audio_bytes == base64.b64decode(SAMPLE_AUDIO_B64)
    assert "language" not in call["data"]
    assert call["data"]["model"] == "whisper-large-v3"
    assert res.engine_mode == "groq_hinglish"
    assert res.deltas[0].sku_id == "SKU-KIR-002"


@pytest.mark.asyncio
async def test_missing_groq_api_key_vs_whitespace_whisper_output(monkeypatch):
    _DummyAsyncClient.recorded_calls = []
    monkeypatch.setattr("apps.api.app.services.voice_ai_service.httpx.AsyncClient", _DummyAsyncClient)
    svc = VoiceAiService()

    # Case 1: Missing GROQ_API_KEY
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", None)
    missing_key_res = await svc.parse_voice(
        VoiceParseRequest(mode="kirana", audio_b64=SAMPLE_AUDIO_B64, audio_mime="audio/webm")
    )
    assert missing_key_res.engine_mode == "offline_fallback"
    assert missing_key_res.normalized_transcript == ""
    assert missing_key_res.deltas == []
    assert len(_DummyAsyncClient.recorded_calls) == 0

    # Case 2: GROQ_API_KEY present, Whisper returns whitespace-only text
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    _DummyAsyncClient.next_exc = None
    _DummyAsyncClient.next_response = SimpleNamespace(
        status_code=200,
        json=lambda: {"text": "   \n\t  "},
        text='{"text": "   \\n\\t  "}',
    )
    empty_asr_res = await svc.parse_voice(
        VoiceParseRequest(mode="kirana", audio_b64=SAMPLE_AUDIO_B64, audio_mime="audio/webm")
    )
    assert empty_asr_res.engine_mode == "offline_fallback"
    assert empty_asr_res.normalized_transcript == ""
    assert empty_asr_res.deltas == []
    assert len(_DummyAsyncClient.recorded_calls) == 1

    # tts_reply_hi must distinguish missing key from Whisper empty/failure response
    assert missing_key_res.tts_reply_hi != empty_asr_res.tts_reply_hi
    assert "key" in (missing_key_res.tts_reply_hi or "").lower()


@pytest.mark.asyncio
async def test_api_voice_parse_endpoint_accepts_audio_without_transcript(monkeypatch):
    _DummyAsyncClient.recorded_calls = []
    _DummyAsyncClient.next_exc = None
    _DummyAsyncClient.next_response = SimpleNamespace(
        status_code=200,
        json=lambda: {"text": "फिनोलेक्स 2.5 एमएम वायर 15 मीटर काट दो और हैवेल्स एमसीबी"},
        text="ok",
    )
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    monkeypatch.setattr("apps.api.app.services.voice_ai_service.httpx.AsyncClient", _DummyAsyncClient)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "electrical",
                "audio_b64": SAMPLE_AUDIO_B64,
                "audio_mime": "audio/mp4;codecs=mp4a.40.2",
                "language": "hi-IN",
            },
        )

    assert resp.status_code == 200
    data = resp.json()
    assert data["engine_mode"] == "groq_hinglish"
    assert len(data["deltas"]) == 1
    assert data["deltas"][0]["sku_id"] == "SKU-ELE-001"
    assert data["deltas"][0]["qty_input"] == 15.0
    assert data["deltas"][0]["unit_input"] == "m"
    assert data["clarification"] is not None
    assert data["clarification"]["confidence"] == 0.78


def test_devanagari_whisper_kirana_brands():
    parser = HinglishParser()

    res1 = parser.parse_command("दो पैकेट मैगी और एक आशीर्वाद आटा 5 केजी", mode="kirana")
    sku_ids1 = [d.sku_id for d in res1.deltas]
    assert "SKU-KIR-008" in sku_ids1
    assert "SKU-KIR-003" in sku_ids1
    maggi = next(d for d in res1.deltas if d.sku_id == "SKU-KIR-008")
    assert maggi.qty_input == 2.0

    res2 = parser.parse_command("एक पार्ले-जी बिस्कुट", mode="kirana")
    assert len(res2.deltas) == 1
    assert res2.deltas[0].sku_id == "SKU-KIR-005"


def test_devanagari_whisper_medical_brands():
    parser = HinglishParser()

    res_aug_dolo = parser.parse_command("ऑगमेंटिन 625 डुओ 4 गोली और डोलो 650", mode="medical")
    assert len(res_aug_dolo.deltas) == 1
    assert res_aug_dolo.deltas[0].sku_id == "SKU-MED-003"
    assert res_aug_dolo.deltas[0].qty_input == 4.0
    assert res_aug_dolo.salt_substitute is not None
    assert res_aug_dolo.salt_substitute.substitute_sku_id == "SKU-MED-002"

    res_calpol = parser.parse_command("दो पत्ता कैलपोल 650", mode="medical")
    assert len(res_calpol.deltas) == 1
    assert res_calpol.deltas[0].sku_id == "SKU-MED-002"
    assert res_calpol.deltas[0].qty_input == 2.0
    assert res_calpol.deltas[0].qty_base == 20.0

    res_azithral = parser.parse_command("एक पत्ता अज़ीथ्रल 500", mode="medical")
    assert len(res_azithral.deltas) == 1
    assert res_azithral.deltas[0].sku_id == "SKU-MED-004"

    res_combi = parser.parse_command("चार गोली कॉमबिफ्लैम", mode="medical")
    assert len(res_combi.deltas) == 1
    assert res_combi.deltas[0].sku_id == "SKU-MED-006"
    assert res_combi.deltas[0].qty_input == 4.0

    res_pan_cet = parser.parse_command("एक पत्ता पैन 40 और सेटिरिज़िन 10 एमजी", mode="medical")
    sku_ids = [d.sku_id for d in res_pan_cet.deltas]
    assert "SKU-MED-007" in sku_ids
    assert "SKU-MED-008" in sku_ids


def test_devanagari_whisper_electrical_brands_and_phonetic_variants():
    parser = HinglishParser()
    matcher = PhoneticMatcher()

    res_fin_mcb = parser.parse_command(
        "फिनोलेक्स 2.5 एमएम वायर 15 मीटर काट दो और हैवेल्स एमसीबी",
        mode="electrical",
    )
    assert len(res_fin_mcb.deltas) == 1
    assert res_fin_mcb.deltas[0].sku_id == "SKU-ELE-001"
    assert res_fin_mcb.deltas[0].qty_input == 15.0
    assert res_fin_mcb.deltas[0].remaining_base_qty == 75.0
    assert res_fin_mcb.clarification is not None
    assert res_fin_mcb.clarification.confidence == 0.78

    res_16a = parser.parse_command("हैवेल्स 16 एम्प एमसीबी", mode="electrical")
    assert len(res_16a.deltas) == 1
    assert res_16a.deltas[0].sku_id == "SKU-ELE-002"
    assert res_16a.clarification is None

    res_led = parser.parse_command("फिलिप्स 9 वॉट एलईडी बल्ब", mode="electrical")
    assert len(res_led.deltas) == 1
    assert res_led.deltas[0].sku_id == "SKU-ELE-004"
    assert res_led.deltas[0].qty_input == 1.0

    # Direct phonetic variant normalization checks
    assert matcher.normalize_phonetic("phinoleks") == matcher.normalize_phonetic("finolex")
    assert matcher.normalize_phonetic("haivels") == matcher.normalize_phonetic("havells")
    assert matcher.normalize_phonetic("kailpol") == matcher.normalize_phonetic("calpol")
    assert matcher.normalize_phonetic("ogmentin") == matcher.normalize_phonetic("augmentin")


@pytest.mark.asyncio
async def test_api_voice_parse_returns_429_on_groq_quota_exceeded(monkeypatch):
    _DummyAsyncClient.recorded_calls = []
    _DummyAsyncClient.next_exc = None
    _DummyAsyncClient.next_response = SimpleNamespace(
        status_code=429,
        headers={"Retry-After": "12"},
        json=lambda: {"error": {"message": "Rate limit reached"}},
        text="Rate limit reached",
    )
    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    monkeypatch.setattr("apps.api.app.services.voice_ai_service.httpx.AsyncClient", _DummyAsyncClient)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/voice/parse",
            json={
                "mode": "kirana",
                "audio_b64": SAMPLE_AUDIO_B64,
                "audio_mime": "audio/webm",
                "language": "hi-IN",
            },
        )

    assert resp.status_code == 429
    assert resp.json() == {"error": "GROQ_QUOTA_EXCEEDED", "retry_after": 12}
    assert resp.headers.get("retry-after") == "12"
