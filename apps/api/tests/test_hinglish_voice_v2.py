"""
VyaparVoice v2.0 - Comprehensive Hinglish Voice, Codec Safety, Devanagari Parity & Latency Suite.
Covers Agent A outputs + Render 512 MB Free Tier dependency safety audit.
"""

from __future__ import annotations

import io
import math
from pathlib import Path
import struct
import time
import wave

import pytest

from apps.api.app.services.audio_preprocessor import (
    DEFAULT_MIN_AUDIO_BYTES,
    RETRY_MESSAGE_HI,
    preprocess_audio_sync,
    resolve_audio_file_meta,
)
from apps.api.app.services.hinglish_canonicalizer import canonicalize_hinglish
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.services.phonetic_matcher import PhoneticMatcher

REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent


def _make_pcm_wav_bytes(
    *,
    duration_ms: int = 350,
    sample_rate: int = 16000,
    amplitude: int = 8000,
    freq_hz: float = 440.0,
) -> bytes:
    """Synthesize a valid 16-bit mono PCM WAV buffer with configurable amplitude/duration."""
    n_frames = int(sample_rate * (duration_ms / 1000.0))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        if amplitude == 0:
            frames = b"\x00\x00" * n_frames
        else:
            samples = [
                int(amplitude * math.sin(2.0 * math.pi * freq_hz * i / sample_rate))
                for i in range(n_frames)
            ]
            frames = struct.pack(f"<{n_frames}h", *samples)
        wf.writeframes(frames)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Render 512 MB Free Tier Dependency Safety Audit
# ---------------------------------------------------------------------------

def test_render_512mb_requirements_audit():
    req_path = REPO_ROOT / "apps" / "api" / "requirements.txt"
    assert req_path.exists(), f"Missing {req_path}"

    raw_lines = [
        line.strip().lower()
        for line in req_path.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    pkg_names = {line.split("==")[0].split(">=")[0].split("<=")[0].split("[")[0].strip() for line in raw_lines}

    forbidden = {
        "opencv-python",
        "opencv-python-headless",
        "rapidocr-onnxruntime",
        "onnxruntime",
        "faster-whisper",
        "torch",
    }
    found_forbidden = pkg_names & forbidden
    assert not found_forbidden, f"Forbidden heavy packages found in requirements.txt: {found_forbidden}"
    assert "httpx" in pkg_names, "Lightweight httpx must be present in requirements.txt"

    # Cross-check pyproject.toml as well
    pyproject_text = (REPO_ROOT / "apps" / "api" / "pyproject.toml").read_text(encoding="utf-8").lower()
    for pkg in forbidden:
        assert f'"{pkg}' not in pyproject_text, f"Forbidden package {pkg} found in pyproject.toml"


# ---------------------------------------------------------------------------
# 2. Audio Codec Safety & Pre-ASR Rejection Gate
# ---------------------------------------------------------------------------

def test_audio_preprocessor_mime_and_codec_safety():
    opus_bytes = b"\x1a\x45\xdf\xa3" + (b"\x22" * 2048)
    mp4_bytes = b"\x00\x00\x00\x18ftypmp42" + (b"\x33" * 2048)
    wav_bytes = _make_pcm_wav_bytes(duration_ms=350, amplitude=7500)

    res_opus = preprocess_audio_sync(
        raw_bytes=opus_bytes,
        mime_type="audio/webm;codecs=opus",
        enable_ffmpeg=False,
    )
    assert res_opus.is_valid is True
    assert res_opus.filename == "audio.webm"
    assert res_opus.extension == ".webm"
    assert res_opus.content_type == "audio/webm"

    res_mp4 = preprocess_audio_sync(
        raw_bytes=mp4_bytes,
        mime_type="audio/mp4",
        enable_ffmpeg=False,
    )
    assert res_mp4.is_valid is True
    assert res_mp4.filename == "audio.mp4"
    assert res_mp4.extension == ".mp4"
    assert res_mp4.content_type == "audio/mp4"

    res_wav = preprocess_audio_sync(
        raw_bytes=wav_bytes,
        mime_type="audio/wav",
        enable_ffmpeg=False,
    )
    assert res_wav.is_valid is True
    assert res_wav.filename == "audio.wav"
    assert res_wav.content_type == "audio/wav"
    assert res_wav.duration_ms is not None and res_wav.duration_ms >= 300.0
    assert res_wav.rms_energy is not None and res_wav.rms_energy > 0.01

    # Fallback magic-byte sniffing never assumes .wav for webm
    fn, ext, ct = resolve_audio_file_meta(None, opus_bytes)
    assert (fn, ext, ct) == ("audio.webm", ".webm", "audio/webm")


def test_audio_preprocessor_rejects_tiny_silent_and_short_buffers():
    tiny_bytes = b"\x00" * (DEFAULT_MIN_AUDIO_BYTES - 100)
    res_tiny = preprocess_audio_sync(
        raw_bytes=tiny_bytes,
        mime_type="audio/webm;codecs=opus",
        enable_ffmpeg=False,
    )
    assert res_tiny.is_valid is False
    assert res_tiny.rejection_reason == "payload_too_small"
    assert res_tiny.retry_message_hi == RETRY_MESSAGE_HI

    empty_res = preprocess_audio_sync(raw_bytes=b"", mime_type="audio/mp4", enable_ffmpeg=False)
    assert empty_res.is_valid is False
    assert empty_res.rejection_reason == "empty_payload"
    assert empty_res.retry_message_hi == RETRY_MESSAGE_HI

    silent_wav = _make_pcm_wav_bytes(duration_ms=400, amplitude=0)
    res_silent = preprocess_audio_sync(raw_bytes=silent_wav, mime_type="audio/wav", enable_ffmpeg=False)
    assert res_silent.is_valid is False
    assert res_silent.rejection_reason == "low_energy_silence"
    assert res_silent.retry_message_hi == RETRY_MESSAGE_HI

    short_wav = _make_pcm_wav_bytes(duration_ms=100, amplitude=8000)
    res_short = preprocess_audio_sync(raw_bytes=short_wav, mime_type="audio/wav", enable_ffmpeg=False)
    assert res_short.is_valid is False
    assert res_short.rejection_reason == "duration_too_short"
    assert res_short.retry_message_hi == RETRY_MESSAGE_HI


# ---------------------------------------------------------------------------
# 3. Hinglish & Devanagari Fluency (14 Distinct Commands)
# ---------------------------------------------------------------------------

def test_kirana_compound_udhaar_exact_paise():
    parser = HinglishParser()
    res = parser.parse_command("20 wala nariyal tel, paav chini, Raju ke khate mein", mode="kirana")
    assert res.payment_mode == "udhaar"
    assert res.customer_name == "Raju Sharma"
    assert len(res.deltas) == 2
    assert res.deltas[0].sku_id == "SKU-KIR-001"
    assert res.deltas[0].line_total_paise == 2000
    assert res.deltas[1].sku_id == "SKU-KIR-002"
    assert res.deltas[1].qty_input == 0.25
    assert res.deltas[1].qty_base == 250.0
    assert res.deltas[1].line_total_paise == 7400
    assert sum(d.line_total_paise for d in res.deltas) == 9400


def test_devanagari_canonicalizes_identically_to_roman_hinglish():
    parser = HinglishParser()
    dev_text = "२० वाला नारियल तेल और पाव चीनी"
    rom_text = "20 wala nariyal tel aur paav chini"

    dev_canon = canonicalize_hinglish(dev_text)
    rom_canon = canonicalize_hinglish(rom_text)
    assert dev_canon.has_devanagari is True
    assert dev_canon.canonical_text == rom_canon.canonical_text

    dev_res = parser.parse_command(dev_text, mode="kirana")
    rom_res = parser.parse_command(rom_text, mode="kirana")
    assert [(d.sku_id, d.qty_input, d.qty_base, d.line_total_paise) for d in dev_res.deltas] == [
        (d.sku_id, d.qty_input, d.qty_base, d.line_total_paise) for d in rom_res.deltas
    ]
    assert sum(d.line_total_paise for d in dev_res.deltas) == 9400


def test_medical_phonetic_augmentin_and_azithral():
    parser = HinglishParser()

    aug = parser.parse_command("ogamentin 625 char goli", mode="medical")
    assert aug.clarification is None
    assert len(aug.deltas) == 1
    d = aug.deltas[0]
    assert d.sku_id == "SKU-MED-003"
    assert "Augmentin 625 Duo" in d.sku_name
    assert d.schedule_class == "H"
    assert d.batch_no == "AUG-2409"
    assert d.qty_input == 4.0
    assert d.qty_base == 4.0
    assert d.remaining_base_qty == 6.0  # 4 of 10 tabs dispensed from strip

    azi = parser.parse_command("ajithral 500", mode="medical")
    assert azi.clarification is None
    assert len(azi.deltas) == 1
    assert azi.deltas[0].sku_id == "SKU-MED-004"
    assert "Azithral 500" in azi.deltas[0].sku_name


def test_self_correction_zero_duplicate_line():
    parser = HinglishParser()
    res = parser.parse_command("parle ji das peti nahi aath peti karo", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-KIR-005"
    assert res.deltas[0].qty_input == 8.0
    assert res.deltas[0].unit_input == "peti"


def test_electrical_ambiguous_mcb_triggers_2pc_clarification_without_mutation():
    parser = HinglishParser()
    res = parser.parse_command("Havells MCB ek piece", mode="electrical")
    assert res.deltas == [], "Ambiguous command must never silently mutate cart"
    assert res.clarification is not None
    assert res.clarification.confidence == 0.78
    assert res.clarification.confidence < 0.85
    labels = " ".join(str(opt.get("label", "")) for opt in res.clarification.options)
    assert "16 Amp" in labels
    assert "32 Amp" in labels


@pytest.mark.parametrize(
    "transcript,mode,expected_sku,expected_qty",
    [
        ("umm bhaiya ek minute 2 packet maggi", "kirana", "SKU-KIR-008", 2.0),
        ("aadha kilo chini", "kirana", "SKU-KIR-002", 0.5),
        ("sawa do kilo chini", "kirana", "SKU-KIR-002", 2.25),
        ("paune do kilo chini", "kirana", "SKU-KIR-002", 1.75),
        ("1kg tata namak upi", "kirana", "SKU-KIR-006", 1.0),
        ("finolex 2.5mm wire 15 meter kaat do", "electrical", "SKU-ELE-001", 15.0),
        ("philips 9w led bulb do piece", "electrical", "SKU-ELE-004", 2.0),
        ("kalpol 650 ek patta", "medical", "SKU-MED-002", 1.0),
        ("दो पत्ता कैलपोल 650", "medical", "SKU-MED-002", 2.0),
    ],
)
def test_additional_hinglish_and_devanagari_commands(transcript, mode, expected_sku, expected_qty):
    parser = HinglishParser()
    res = parser.parse_command(transcript, mode=mode)
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == expected_sku
    assert res.deltas[0].qty_input == expected_qty


def test_offline_voice_pipeline_latency_p95_under_150ms():
    matcher = PhoneticMatcher()
    parser = HinglishParser()
    commands = [
        ("20 wala nariyal tel, paav chini, Raju ke khate mein", "kirana"),
        ("२० वाला नारियल तेल और पाव चीनी", "kirana"),
        ("ogamentin 625 char goli", "medical"),
        ("ajithral 500", "medical"),
        ("parle ji das peti nahi aath peti karo", "kirana"),
        ("Havells MCB ek piece", "electrical"),
        ("finolex 2.5mm wire 15 meter kaat do", "electrical"),
        ("umm bhaiya ek minute 2 packet maggi", "kirana"),
        ("दो पत्ता कैलपोल 650", "medical"),
        ("1kg tata namak upi", "kirana"),
    ]

    # Warm-up pass
    for text, mode in commands[:3]:
        canon = canonicalize_hinglish(text)
        matcher.match_sku(canon.canonical_text, mode=mode)
        parser.parse_command(text, mode=mode)

    timings_ms = []
    for _ in range(10):
        for text, mode in commands:
            t0 = time.perf_counter()
            canon = canonicalize_hinglish(text)
            matcher.match_sku(canon.canonical_text, mode=mode)
            parser.parse_command(text, mode=mode)
            timings_ms.append((time.perf_counter() - t0) * 1000.0)

    timings_ms.sort()
    p95_idx = int(len(timings_ms) * 0.95) - 1
    p95_ms = timings_ms[max(0, p95_idx)]
    assert p95_ms < 150.0, f"Offline voice pipeline p95 too slow: {p95_ms:.2f}ms (budget 150ms)"


# ---------------------------------------------------------------------------
# 4. Zero-Groq Guarantee for Transcript-Only / Web Speech Requests
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
@pytest.mark.parametrize("audio_b64", ["", None])
async def test_transcript_only_skips_groq_sarvam_hf_and_returns_web_speech(
    monkeypatch, audio_b64
):
    from unittest.mock import AsyncMock
    from apps.api.app.core import config
    from apps.api.app.services.voice_ai_service import VoiceAiService, VoiceParseRequest

    monkeypatch.setattr(config.settings, "GROQ_API_KEY", "test-groq-key")
    monkeypatch.setattr(config.settings, "SARVAM_API_KEY", "test-sarvam-key")
    monkeypatch.setenv("HF_ASR_WORKER_URL", "https://hf.example/asr")

    svc = VoiceAiService()
    groq_spy = AsyncMock(side_effect=AssertionError("Groq ASR must NOT be called"))
    sarvam_spy = AsyncMock(side_effect=AssertionError("Sarvam ASR must NOT be called"))
    hf_spy = AsyncMock(side_effect=AssertionError("HF ASR must NOT be called"))
    monkeypatch.setattr(svc, "_transcribe_groq", groq_spy)
    monkeypatch.setattr(svc, "_transcribe_sarvam", sarvam_spy)
    monkeypatch.setattr(svc, "_transcribe_hf_worker", hf_spy)

    req = VoiceParseRequest(
        mode="kirana",
        transcript="20 wala nariyal tel, paav chini, Raju ke khate mein",
        audio_b64=audio_b64,
        cart_snapshot=[],
    )
    res = await svc.parse_voice(req)

    groq_spy.assert_not_called()
    sarvam_spy.assert_not_called()
    hf_spy.assert_not_called()
    assert res.engine_mode in ("web_speech", "browser_web_speech")
    assert res.payment_mode == "udhaar"
    assert res.customer_name == "Raju Sharma"
    assert len(res.deltas) == 2
    assert sum(d.line_total_paise for d in res.deltas) == 9400


# ---------------------------------------------------------------------------
# 5. Capsule == Tablet Equivalence & Loose Single-Unit Medical Math
# ---------------------------------------------------------------------------

def _make_itrachem_and_itracip_catalog():
    from apps.api.app.services.catalog_service import SkuItem, SkuBatch

    return [
        SkuItem(
            sku_id="SKU-OCR-ITRACHEM",
            mode="medical",
            name="ITRACHEM 200 CAP",
            hinglish_aliases=["itrachem 200 cap"],
            salt_name=None,
            schedule_class="H",
            base_unit="tab",
            pack_unit="strip",
            pack_size=10.0,
            mrp_paise=23625,
            price_basis_qty=10,
            cost_paise=5800,
            gst_rate_bps=500,
            warranty_months=0,
            reorder_level=10.0,
            velocity_score=80,
            stock_base_qty=10.0,
            strength="200mg",
            dosage_form="capsule",
            is_perishable=True,
            batches=[
                SkuBatch(
                    batch_id="BAT-ITRA-1",
                    batch_no="SPA260573",
                    expiry_date="2028-01-31",
                    qty_base=10.0,
                    mrp_paise=23625,
                    distributor_name="SINGHAL AGENCIES",
                    returned_flag=False,
                )
            ],
        ),
        SkuItem(
            sku_id="SKU-OCR-ITRACIP",
            mode="medical",
            name="ITRACIP 200TAB 10*",
            hinglish_aliases=["itracip 200tab 10*"],
            salt_name=None,
            schedule_class="H",
            base_unit="tab",
            pack_unit="strip",
            pack_size=10.0,
            mrp_paise=23625,
            price_basis_qty=10,
            cost_paise=9700,
            gst_rate_bps=500,
            warranty_months=0,
            reorder_level=10.0,
            velocity_score=75,
            stock_base_qty=10.0,
            strength="200mg",
            dosage_form="tablet",
            is_perishable=True,
            batches=[
                SkuBatch(
                    batch_id="BAT-ITRC-1",
                    batch_no="26S3GCA057",
                    expiry_date="2028-01-31",
                    qty_base=10.0,
                    mrp_paise=23625,
                    distributor_name="SINGHAL AGENCIES",
                    returned_flag=False,
                )
            ],
        ),
    ]


@pytest.mark.parametrize(
    "transcript,expected_qty,expected_unit,expected_qty_base,expected_unit_price,expected_total",
    [
        ("दो इट्रैकैम कैप्सूल जोड़ो", 2.0, "tab", 2.0, 2363, 4725),
        ("दो इट्रैकैम टैबलेट जोड़ो", 2.0, "tab", 2.0, 2363, 4725),
        ("इट्रैकैम कैप्सूल", 1.0, "tab", 1.0, 2363, 2363),
        ("इट्रैकैम टैबलेट", 1.0, "tab", 1.0, 2363, 2363),
        ("do itrachem200 cap", 2.0, "tab", 2.0, 2363, 4725),
        ("do itracam200 cap", 2.0, "tab", 2.0, 2363, 4725),
        ("itrachem200 cap", 1.0, "tab", 1.0, 2363, 2363),
        ("2 itrachem capsule jodo", 2.0, "tab", 2.0, 2363, 4725),
        ("2 itrachem tablet", 2.0, "tab", 2.0, 2363, 4725),
        ("2 itrachem cap", 2.0, "tab", 2.0, 2363, 4725),
        ("2 intracam capsule", 2.0, "tab", 2.0, 2363, 4725),
        ("itrachem 200 capsule", 1.0, "tab", 1.0, 2363, 2363),
        ("दो पत्ता इट्रैकैम", 2.0, "strip", 20.0, 23625, 47250),
        ("2 strip itrachem", 2.0, "strip", 20.0, 23625, 47250),
    ],
)
def test_itrachem_capsule_tablet_equivalence_and_loose_unit_pricing(
    transcript,
    expected_qty,
    expected_unit,
    expected_qty_base,
    expected_unit_price,
    expected_total,
):
    parser = HinglishParser(catalog=_make_itrachem_and_itracip_catalog(), allow_empty=True)
    res = parser.parse_command(transcript, mode="medical")
    assert res.clarification is None
    assert len(res.deltas) == 1
    d = res.deltas[0]
    assert d.sku_id == "SKU-OCR-ITRACHEM"
    assert d.confidence >= 0.85
    assert d.qty_input == expected_qty
    assert d.unit_input == expected_unit
    assert d.qty_base == expected_qty_base
    assert d.base_unit == "tab"
    assert d.unit_price_paise == expected_unit_price
    assert d.line_total_paise == expected_total


def test_itrachem_does_not_confuse_with_itracip():
    parser = HinglishParser(catalog=_make_itrachem_and_itracip_catalog(), allow_empty=True)
    res = parser.parse_command("इट्रासिप टैबलेट", mode="medical")
    assert res.clarification is None
    assert len(res.deltas) == 1
    assert res.deltas[0].sku_id == "SKU-OCR-ITRACIP"
    assert res.deltas[0].qty_input == 1.0
    assert res.deltas[0].unit_input == "tab"
    assert res.deltas[0].line_total_paise == 2363


def test_medicine_named_sku_matches_even_if_stored_in_kirana_mode():
    from apps.api.app.services.catalog_service import SkuItem

    kirana_saved_med = SkuItem(
        sku_id="SKU-OCR-ITRA-KIR",
        mode="kirana",
        name="ITRACHEM 200 CAP",
        hinglish_aliases=["itrachem 200 cap"],
        base_unit="strip",
        pack_unit="strip",
        pack_size=1.0,
        mrp_paise=23625,
        price_basis_qty=1,
        cost_paise=5800,
        gst_rate_bps=500,
        stock_base_qty=1.0,
    )
    parser = HinglishParser(catalog=[kirana_saved_med], allow_empty=True)
    for q in ("do itrachem200 cap", "do itracam200 cap", "इट्राकैम 200", "दो इट्रैकैम कैप्सूल जोड़ो"):
        res = parser.parse_command(q, mode="kirana")
        assert len(res.deltas) == 1, f"Failed for {q!r}: {res.tts_reply_hi}"
        assert res.deltas[0].sku_id == "SKU-OCR-ITRA-KIR"
        assert res.deltas[0].confidence >= 0.85


@pytest.mark.parametrize(
    "transcript,expected_qty,expected_total",
    [
        ("10 capsules of dicloran a", 10.0, 8390),
        ("2 capsules of dicloran a", 2.0, 1678),
        ("दो कैप्सूल डाइक्लोरान ए", 2.0, 1678),
    ],
)
def test_dicloran_a_capsule_voice_commands_use_loose_tab_math(
    transcript, expected_qty, expected_total
):
    from apps.api.app.services.catalog_service import SkuItem

    diclo = SkuItem(
        sku_id="SKU-OCR-DICLO",
        mode="medical",
        name="DICLORAN-A TAB",
        hinglish_aliases=["dicloran-a tab"],
        base_unit="tab",
        pack_unit="strip",
        pack_size=10.0,
        mrp_paise=8390,
        price_basis_qty=10,
        cost_paise=870,
        gst_rate_bps=500,
        stock_base_qty=100.0,
        dosage_form="tablet",
    )
    parser = HinglishParser(catalog=[diclo], allow_empty=True)
    res = parser.parse_command(transcript, mode="medical")
    assert len(res.deltas) == 1, f"Failed for {transcript!r}: {res.tts_reply_hi}"
    d = res.deltas[0]
    assert d.sku_id == "SKU-OCR-DICLO"
    assert d.qty_input == expected_qty
    assert d.unit_input == "tab"
    assert d.qty_base == expected_qty
    assert d.line_total_paise == expected_total
