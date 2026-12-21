"""
VyaparVoice v2.0 - Render-Safe Cross-Platform Mobile Audio Preprocessor.

Normalizes browser/mobile MediaRecorder payloads (iOS Safari MP4/M4A, Android WebM/Opus,
Firefox Ogg, raw WAV) for cloud ASR (Sarvam / Groq Whisper / HF Worker) using only
Python stdlib and an optional lightweight `ffmpeg` subprocess.

Design constraints:
- Zero heavy ML imports (no numpy, scipy, torch, librosa, pydub) to stay well within
  Render's 512 MB RAM budget.
- Never assume `.wav`: always map MIME types (and sniff magic bytes when needed) to
  accurate file extensions and clean content-types for multipart uploads.
- Graceful degradation: if `ffmpeg` is missing or fails, pass the properly suffixed
  original bytes without crashing.
- Pre-ASR gate: reject empty/ultra-short (< 1.5 KB) or silent/sub-200ms PCM payloads
  with a helpful Hinglish retry prompt before hitting paid cloud ASR.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
from dataclasses import dataclass
import io
import logging
import math
import os
import shutil
import struct
import subprocess
import tempfile
from typing import Dict, Optional, Tuple
import wave

logger = logging.getLogger("vyaparvoice_audio_preprocessor")

RETRY_MESSAGE_HI = "Awaaz saaf nahi aayi, dobara boliye"
DEFAULT_MIN_AUDIO_BYTES = 1536  # 1.5 KB
DEFAULT_MIN_DURATION_MS = 200.0
DEFAULT_MIN_RMS_ENERGY = 0.001  # ~ -60 dBFS for 16-bit signed PCM
DEFAULT_FFMPEG_TIMEOUT_SEC = 8.0

# Maps normalized base MIME types -> (filename, extension, clean_content_type)
AUDIO_MIME_MAP: Dict[str, Tuple[str, str, str]] = {
    "audio/webm": ("audio.webm", ".webm", "audio/webm"),
    "video/webm": ("audio.webm", ".webm", "audio/webm"),
    "audio/mp4": ("audio.mp4", ".mp4", "audio/mp4"),
    "video/mp4": ("audio.mp4", ".mp4", "audio/mp4"),
    "audio/m4a": ("audio.m4a", ".m4a", "audio/mp4"),
    "audio/x-m4a": ("audio.m4a", ".m4a", "audio/mp4"),
    "audio/mp4a-latm": ("audio.m4a", ".m4a", "audio/mp4"),
    "audio/aac": ("audio.aac", ".aac", "audio/aac"),
    "audio/x-aac": ("audio.aac", ".aac", "audio/aac"),
    "audio/ogg": ("audio.ogg", ".ogg", "audio/ogg"),
    "application/ogg": ("audio.ogg", ".ogg", "audio/ogg"),
    "audio/opus": ("audio.ogg", ".ogg", "audio/ogg"),
    "audio/mpeg": ("audio.mp3", ".mp3", "audio/mpeg"),
    "audio/mp3": ("audio.mp3", ".mp3", "audio/mpeg"),
    "audio/mpga": ("audio.mpga", ".mpga", "audio/mpeg"),
    "audio/flac": ("audio.flac", ".flac", "audio/flac"),
    "audio/x-flac": ("audio.flac", ".flac", "audio/flac"),
    "audio/wav": ("audio.wav", ".wav", "audio/wav"),
    "audio/x-wav": ("audio.wav", ".wav", "audio/wav"),
    "audio/wave": ("audio.wav", ".wav", "audio/wav"),
    "audio/vnd.wave": ("audio.wav", ".wav", "audio/wav"),
    "audio/3gpp": ("audio.3gp", ".3gp", "audio/3gpp"),
    "audio/amr": ("audio.amr", ".amr", "audio/amr"),
}


class AudioValidationError(ValueError):
    """Raised when audio fails pre-ASR validation and raise_on_invalid=True."""

    def __init__(
        self,
        reason: str,
        retry_message_hi: str = RETRY_MESSAGE_HI,
    ) -> None:
        self.reason = reason
        self.retry_message_hi = retry_message_hi
        super().__init__(f"{reason}: {retry_message_hi}")


@dataclass(frozen=True)
class PreprocessedAudio:
    """Normalized audio payload and metadata ready for multipart cloud ASR upload."""

    audio_bytes: bytes
    filename: str
    extension: str
    content_type: str
    original_mime_type: str
    transcoded: bool = False
    duration_ms: Optional[float] = None
    rms_energy: Optional[float] = None
    is_valid: bool = True
    rejection_reason: Optional[str] = None
    retry_message_hi: Optional[str] = None


def normalize_mime_type(mime_type: Optional[str]) -> str:
    """Strip codec/charset parameters and lowercase a MIME type string."""
    if not mime_type:
        return ""
    return mime_type.split(";", 1)[0].strip().lower()


def sniff_audio_mime(raw_bytes: bytes) -> Optional[str]:
    """Best-effort magic-byte container detection when MIME type is absent or generic."""
    if len(raw_bytes) < 4:
        return None
    if raw_bytes[:4] == b"RIFF" and len(raw_bytes) >= 12 and raw_bytes[8:12] == b"WAVE":
        return "audio/wav"
    if raw_bytes[:4] == b"\x1a\x45\xdf\xa3":
        return "audio/webm"
    if raw_bytes[:4] == b"OggS":
        return "audio/ogg"
    if raw_bytes[:4] == b"fLaC":
        return "audio/flac"
    if len(raw_bytes) >= 8 and raw_bytes[4:8] == b"ftyp":
        brand = raw_bytes[8:12]
        if brand in (b"M4A ", b"M4B ", b"M4P "):
            return "audio/m4a"
        return "audio/mp4"
    if raw_bytes[:3] == b"ID3" or (raw_bytes[0] == 0xFF and (raw_bytes[1] & 0xE6) == 0xE2):
        return "audio/mpeg"
    if raw_bytes[0] == 0xFF and (raw_bytes[1] & 0xF6) == 0xF0:
        return "audio/aac"
    if raw_bytes[:6] == b"#!AMR\n":
        return "audio/amr"
    return None


def resolve_audio_file_meta(
    mime_type: Optional[str],
    raw_bytes: Optional[bytes] = None,
) -> Tuple[str, str, str]:
    """
    Map browser/mobile MIME types (with optional codec params) to
    `(filename, extension, clean_content_type)`. Never assumes `.wav`.
    """
    base_mime = normalize_mime_type(mime_type)
    if base_mime in AUDIO_MIME_MAP:
        return AUDIO_MIME_MAP[base_mime]

    if raw_bytes:
        sniffed = sniff_audio_mime(raw_bytes)
        if sniffed and sniffed in AUDIO_MIME_MAP:
            return AUDIO_MIME_MAP[sniffed]

    # Default to webm (most common MediaRecorder format) rather than assuming .wav
    return AUDIO_MIME_MAP["audio/webm"]


def decode_audio_input(
    audio_b64: Optional[str] = None,
    raw_bytes: Optional[bytes] = None,
    mime_type: Optional[str] = None,
) -> Tuple[bytes, Optional[str]]:
    """
    Extract raw audio bytes and resolved MIME type from either `raw_bytes` or `audio_b64`
    (supporting optional `data:<mime>;base64,...` data URI prefixes).
    """
    resolved_mime = mime_type.strip() if isinstance(mime_type, str) and mime_type.strip() else None

    if raw_bytes is not None:
        return bytes(raw_bytes), resolved_mime

    if audio_b64 is None:
        raise AudioValidationError("empty_payload")

    raw = audio_b64.strip()
    if raw.lower().startswith("data:") and "," in raw:
        header, raw = raw.split(",", 1)
        raw = raw.strip()
        if not resolved_mime:
            uri_mime = header[5:].split(";base64", 1)[0].strip()
            if uri_mime:
                resolved_mime = uri_mime

    if not raw:
        raise AudioValidationError("empty_payload")

    try:
        decoded = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AudioValidationError("invalid_base64") from exc

    return decoded, resolved_mime


def _inspect_pcm_wav(wav_bytes: bytes) -> Tuple[Optional[float], Optional[float]]:
    """
    Inspect a WAV payload using stdlib `wave` and return `(duration_ms, rms_energy)`.
    Returns `(None, None)` if the payload is not a valid PCM WAV.
    """
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            sample_rate = wf.getframerate()
            n_frames = wf.getnframes()
            sampwidth = wf.getsampwidth()
            n_channels = wf.getnchannels()
            if sample_rate <= 0:
                return None, None
            duration_ms = (n_frames / float(sample_rate)) * 1000.0
            if n_frames == 0:
                return 0.0, 0.0

            frames = wf.readframes(n_frames)
            if sampwidth != 2 or not frames:
                return duration_ms, None

            sample_count = len(frames) // 2
            if sample_count == 0 or n_channels <= 0:
                return duration_ms, 0.0

            # Trim any trailing odd byte defensively
            aligned = frames[: sample_count * 2]
            sum_sq = 0.0
            for (sample,) in struct.iter_unpack("<h", aligned):
                sum_sq += sample * sample
            rms = math.sqrt(sum_sq / sample_count) / 32768.0
            return duration_ms, rms
    except (wave.Error, EOFError, struct.error):
        return None, None


def _transcode_with_ffmpeg(
    raw_bytes: bytes,
    input_extension: str,
    timeout_sec: float = DEFAULT_FFMPEG_TIMEOUT_SEC,
) -> Optional[bytes]:
    """
    Transcode audio bytes to 16 kHz, 16-bit signed mono PCM WAV with leading/trailing
    silence removal and EBU R128 loudness normalization (-3 dBFS true peak) via `ffmpeg`.
    Returns None if `ffmpeg` is unavailable or fails.
    """
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return None

    in_path: Optional[str] = None
    out_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=input_extension, delete=False) as in_tmp:
            in_tmp.write(raw_bytes)
            in_path = in_tmp.name

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as out_tmp:
            out_path = out_tmp.name

        # Trim leading and trailing silence without cutting mid-sentence pauses,
        # then normalize loudness with true-peak ceiling at -3 dBFS.
        audio_filter = (
            "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-45dB,"
            "areverse,"
            "silenceremove=start_periods=1:start_duration=0.10:start_threshold=-45dB,"
            "areverse,"
            "loudnorm=I=-16:TP=-3.0:LRA=11"
        )
        cmd = [
            ffmpeg_bin,
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            in_path,
            "-af",
            audio_filter,
            "-ar",
            "16000",
            "-ac",
            "1",
            "-acodec",
            "pcm_s16le",
            "-f",
            "wav",
            out_path,
        ]
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout_sec,
            check=False,
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            logger.warning("ffmpeg transcode failed (rc=%s): %s", proc.returncode, err)
            return None

        with open(out_path, "rb") as out_f:
            wav_bytes = out_f.read()
        if not wav_bytes:
            return None
        return wav_bytes
    except (OSError, subprocess.SubprocessError) as exc:
        logger.warning("ffmpeg subprocess error, falling back to original bytes: %s", exc)
        return None
    finally:
        for path in (in_path, out_path):
            if path:
                try:
                    os.remove(path)
                except OSError:
                    pass


def _make_rejected(
    reason: str,
    raw_bytes: bytes = b"",
    filename: str = "audio.webm",
    extension: str = ".webm",
    content_type: str = "audio/webm",
    original_mime_type: str = "",
    transcoded: bool = False,
    duration_ms: Optional[float] = None,
    rms_energy: Optional[float] = None,
    raise_on_invalid: bool = False,
) -> PreprocessedAudio:
    if raise_on_invalid:
        raise AudioValidationError(reason, RETRY_MESSAGE_HI)
    return PreprocessedAudio(
        audio_bytes=raw_bytes,
        filename=filename,
        extension=extension,
        content_type=content_type,
        original_mime_type=original_mime_type,
        transcoded=transcoded,
        duration_ms=duration_ms,
        rms_energy=rms_energy,
        is_valid=False,
        rejection_reason=reason,
        retry_message_hi=RETRY_MESSAGE_HI,
    )


def preprocess_audio_sync(
    audio_b64: Optional[str] = None,
    raw_bytes: Optional[bytes] = None,
    mime_type: Optional[str] = None,
    *,
    min_bytes: int = DEFAULT_MIN_AUDIO_BYTES,
    min_duration_ms: float = DEFAULT_MIN_DURATION_MS,
    min_rms_energy: float = DEFAULT_MIN_RMS_ENERGY,
    enable_ffmpeg: bool = True,
    ffmpeg_timeout_sec: float = DEFAULT_FFMPEG_TIMEOUT_SEC,
    raise_on_invalid: bool = False,
) -> PreprocessedAudio:
    """
    Synchronously validate, normalize, and optionally transcode mobile/browser audio.

    Returns a `PreprocessedAudio` instance. When `is_valid` is `False`, `retry_message_hi`
    contains the Hinglish prompt `"Awaaz saaf nahi aayi, dobara boliye"` (or raises
    `AudioValidationError` when `raise_on_invalid=True`).
    """
    try:
        decoded_bytes, resolved_mime = decode_audio_input(
            audio_b64=audio_b64,
            raw_bytes=raw_bytes,
            mime_type=mime_type,
        )
    except AudioValidationError as exc:
        filename, extension, content_type = resolve_audio_file_meta(mime_type)
        return _make_rejected(
            reason=exc.reason,
            filename=filename,
            extension=extension,
            content_type=content_type,
            original_mime_type=normalize_mime_type(mime_type),
            raise_on_invalid=raise_on_invalid,
        )

    filename, extension, content_type = resolve_audio_file_meta(resolved_mime, decoded_bytes)
    original_mime = normalize_mime_type(resolved_mime) or (sniff_audio_mime(decoded_bytes) or "")

    if not decoded_bytes:
        return _make_rejected(
            reason="empty_payload",
            filename=filename,
            extension=extension,
            content_type=content_type,
            original_mime_type=original_mime,
            raise_on_invalid=raise_on_invalid,
        )

    if len(decoded_bytes) < min_bytes:
        return _make_rejected(
            reason="payload_too_small",
            raw_bytes=decoded_bytes,
            filename=filename,
            extension=extension,
            content_type=content_type,
            original_mime_type=original_mime,
            raise_on_invalid=raise_on_invalid,
        )

    final_bytes = decoded_bytes
    final_filename = filename
    final_extension = extension
    final_content_type = content_type
    transcoded = False

    if enable_ffmpeg:
        wav_bytes = _transcode_with_ffmpeg(
            decoded_bytes,
            input_extension=extension,
            timeout_sec=ffmpeg_timeout_sec,
        )
        if wav_bytes is not None:
            final_bytes = wav_bytes
            final_filename = "audio.wav"
            final_extension = ".wav"
            final_content_type = "audio/wav"
            transcoded = True

    duration_ms: Optional[float] = None
    rms_energy: Optional[float] = None
    if final_extension == ".wav" or sniff_audio_mime(final_bytes) == "audio/wav":
        duration_ms, rms_energy = _inspect_pcm_wav(final_bytes)
        if duration_ms is not None and duration_ms < min_duration_ms:
            return _make_rejected(
                reason="duration_too_short",
                raw_bytes=final_bytes,
                filename=final_filename,
                extension=final_extension,
                content_type=final_content_type,
                original_mime_type=original_mime,
                transcoded=transcoded,
                duration_ms=duration_ms,
                rms_energy=rms_energy,
                raise_on_invalid=raise_on_invalid,
            )
        if rms_energy is not None and rms_energy < min_rms_energy:
            return _make_rejected(
                reason="low_energy_silence",
                raw_bytes=final_bytes,
                filename=final_filename,
                extension=final_extension,
                content_type=final_content_type,
                original_mime_type=original_mime,
                transcoded=transcoded,
                duration_ms=duration_ms,
                rms_energy=rms_energy,
                raise_on_invalid=raise_on_invalid,
            )

    return PreprocessedAudio(
        audio_bytes=final_bytes,
        filename=final_filename,
        extension=final_extension,
        content_type=final_content_type,
        original_mime_type=original_mime,
        transcoded=transcoded,
        duration_ms=duration_ms,
        rms_energy=rms_energy,
        is_valid=True,
        rejection_reason=None,
        retry_message_hi=None,
    )


async def preprocess_audio(
    audio_b64: Optional[str] = None,
    raw_bytes: Optional[bytes] = None,
    mime_type: Optional[str] = None,
    *,
    min_bytes: int = DEFAULT_MIN_AUDIO_BYTES,
    min_duration_ms: float = DEFAULT_MIN_DURATION_MS,
    min_rms_energy: float = DEFAULT_MIN_RMS_ENERGY,
    enable_ffmpeg: bool = True,
    ffmpeg_timeout_sec: float = DEFAULT_FFMPEG_TIMEOUT_SEC,
    raise_on_invalid: bool = False,
) -> PreprocessedAudio:
    """
    Async wrapper around `preprocess_audio_sync` that offloads blocking base64/WAV/ffmpeg
    work to a worker thread without blocking the FastAPI event loop.
    """
    return await asyncio.to_thread(
        preprocess_audio_sync,
        audio_b64=audio_b64,
        raw_bytes=raw_bytes,
        mime_type=mime_type,
        min_bytes=min_bytes,
        min_duration_ms=min_duration_ms,
        min_rms_energy=min_rms_energy,
        enable_ffmpeg=enable_ffmpeg,
        ffmpeg_timeout_sec=ffmpeg_timeout_sec,
        raise_on_invalid=raise_on_invalid,
    )


__all__ = [
    "AUDIO_MIME_MAP",
    "AudioValidationError",
    "DEFAULT_FFMPEG_TIMEOUT_SEC",
    "DEFAULT_MIN_AUDIO_BYTES",
    "DEFAULT_MIN_DURATION_MS",
    "DEFAULT_MIN_RMS_ENERGY",
    "PreprocessedAudio",
    "RETRY_MESSAGE_HI",
    "decode_audio_input",
    "normalize_mime_type",
    "preprocess_audio",
    "preprocess_audio_sync",
    "resolve_audio_file_meta",
    "sniff_audio_mime",
]
