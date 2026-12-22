"use client";

import * as React from "react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { apiClient } from "@/lib/apiClient";
import { dexieDb, getCachedCustomers } from "@/lib/dexieDb";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";
import { isDemoMode } from "@/lib/demoFixtures";
import { parseOfflineTranscript } from "@/lib/offlineVoiceParser";
import {
  MobileVoiceRecorder,
  detectBrowserAudioCapabilities,
  getSupportedAudioMimeType,
  shouldPreferWebSpeech,
  SUPPORTED_AUDIO_MIME_TYPES,
  DEFAULT_MAX_RECORDING_MS,
  DEFAULT_MIN_BLOB_BYTES,
  type AudioCapabilityStatus,
  type RecordedAudioResult,
} from "@/lib/audioRecorder";

export interface VoiceLineDelta {
  action: "add" | "update" | "remove" | "undo";
  mode?: "set" | "increment";
  sku_id: string;
  sku_name: string;
  qty_input: number;
  unit_input: string;
  qty_base: number;
  base_unit: string;
  unit_price_paise: number;
  line_total_paise: number;
  batch_no?: string;
  expiry_date?: string;
  schedule_class?: "NONE" | "OTC" | "H" | "H1";
  warranty_months?: number;
  remaining_base_qty?: number;
  confidence: number;
}

export interface VoiceClarificationOption {
  sku_id: string;
  label: string;
  rating?: string;
  mrp_paise: number;
  in_stock?: boolean;
  [key: string]: any;
}

export interface VoiceClarification {
  prompt_hi: string;
  confidence: number;
  options: VoiceClarificationOption[];
}

export interface SaltSubstituteOption {
  requested_sku: string;
  salt_name: string;
  substitute_sku_id: string;
  substitute_name: string;
  strips_in_stock: number;
  mrp_paise: number;
  prompt_hi: string;
  requires_prescription_confirmation?: boolean;
}

export type VoiceEngineMode =
  | "web_speech"
  | "browser_web_speech"
  | "sarvam_hinglish"
  | "groq_hinglish"
  | "hf_asr_fallback"
  | "cloud"
  | "offline_fallback";

export interface VoiceParseResponse {
  normalized_transcript: string;
  latency_ms: number;
  engine_mode: VoiceEngineMode;
  deltas: VoiceLineDelta[];
  clarification?: VoiceClarification | null;
  salt_substitute?: SaltSubstituteOption | null;
  customer_name?: string | null;
  payment_mode?: "cash" | "upi" | "udhaar" | null;
  tts_reply_hi?: string | null;
}

export interface VoiceTtsResponse {
  audio_b64: string;
  mime_type: string;
  fallback_browser_tts: boolean;
}

export interface VoiceRepriceResponse {
  sku_id: string;
  qty_input: number;
  unit_input: string;
  qty_base: number;
  base_unit: string;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface UseVoiceOrbOptions {
  mode?: StoreMode;
  onParsed?: (response: VoiceParseResponse) => void | Promise<void>;
  onError?: (error: Error) => void;
}

export const PREFERRED_AUDIO_MIMES = SUPPORTED_AUDIO_MIME_TYPES;
export const MIN_AUDIO_BLOB_BYTES = DEFAULT_MIN_BLOB_BYTES;
export const MAX_RECORDING_MS = DEFAULT_MAX_RECORDING_MS;

export function pickSupportedAudioMime(): string {
  return getSupportedAudioMimeType();
}

export function isChromeDesktopBrowser(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }

  const ua = navigator.userAgent || "";
  const hasSpeechRec = Boolean(
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  );
  if (!hasSpeechRec) {
    return false;
  }

  const isMobileUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
  const isIpadDesktopUa =
    /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  const isBrave = Boolean((navigator as any).brave);
  const isOpera = /OPR\//i.test(ua);
  const isVivaldi = /Vivaldi\//i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);
  const isFirefox = /Firefox\//i.test(ua);
  const isChromeOrEdge = /(Chrome|Chromium|Edg)\//i.test(ua);

  return (
    isChromeOrEdge &&
    !isMobileUa &&
    !isIpadDesktopUa &&
    !isBrave &&
    !isOpera &&
    !isVivaldi &&
    !isSamsung &&
    !isFirefox
  );
}

export function useVoiceOrb(options: UseVoiceOrbOptions = {}) {
  const storeMode = usePosStore((state) => state.activeMode);
  const activeMode = options.mode ?? storeMode;

  const isStoreListening = usePosStore((state) => state.isListening);
  const setStoreListening = usePosStore((state) => state.setIsListening);
  const storeTranscript = usePosStore((state) => state.transcript);
  const setStoreTranscript = usePosStore((state) => state.setTranscript);
  const setActiveChip = usePosStore((state) => state.setActiveChip);
  const offlineMode = usePosStore((state) => state.offlineMode);
  const toastOffline = usePosStore((state) => state.toastOffline);

  const [engineMode, setEngineMode] = React.useState<VoiceEngineMode>(
    offlineMode ? "offline_fallback" : "cloud"
  );
  const [latencyMs, setLatencyMs] = React.useState<number>(140);
  const [isSpeaking, setIsSpeaking] = React.useState<boolean>(false);
  const [isProcessing, setIsProcessing] = React.useState<boolean>(false);
  const [lastResponse, setLastResponse] = React.useState<VoiceParseResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [speechLang, setSpeechLang] = React.useState<"en-IN" | "hi-IN">("en-IN");
  const [rmsLevel, setRmsLevel] = React.useState<number>(0);
  const [audioStatus, setAudioStatus] = React.useState<AudioCapabilityStatus>("ready");

  const activeAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const recorderRef = React.useRef<MobileVoiceRecorder | null>(null);
  const recognitionRef = React.useRef<any | null>(null);
  const webSpeechPreferredRef = React.useRef<boolean | null>(null);
  const webSpeechUnavailableRef = React.useRef<boolean>(false);
  const isStartingRecordingRef = React.useRef<boolean>(false);
  const isProcessingRef = React.useRef<boolean>(false);
  const isMountedRef = React.useRef<boolean>(true);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;

  const setProcessingState = React.useCallback((next: boolean) => {
    isProcessingRef.current = next;
    if (isMountedRef.current) {
      setIsProcessing(next);
    }
  }, []);

  // Detect browser audio & Web Speech capabilities on mount (SSR-safe)
  React.useEffect(() => {
    let cancelled = false;
    const caps = detectBrowserAudioCapabilities();
    setAudioStatus(caps.status);

    void shouldPreferWebSpeech().then((prefer) => {
      if (cancelled || !isMountedRef.current) return;
      if (webSpeechUnavailableRef.current) {
        webSpeechPreferredRef.current = false;
        return;
      }
      webSpeechPreferredRef.current = prefer;
      if (prefer && !usePosStore.getState().offlineMode) {
        setEngineMode("web_speech");
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Sync with store's offlineMode toggle bidirectionally
  React.useEffect(() => {
    if (offlineMode) {
      setEngineMode("offline_fallback");
    } else if (webSpeechPreferredRef.current && !webSpeechUnavailableRef.current) {
      setEngineMode("web_speech");
    } else {
      setEngineMode("cloud");
    }
  }, [offlineMode]);

  /**
   * Instant Barge-In helper:
   * Immediately cancels window.speechSynthesis and pauses/resets any playing TTS <audio>.
   */
  const stopSpeaking = React.useCallback(() => {
    if (typeof window !== "undefined") {
      if (window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore SpeechSynthesis cancel errors on older mobile engines
        }
      }
      if (activeAudioRef.current) {
        try {
          activeAudioRef.current.pause();
          activeAudioRef.current.currentTime = 0;
        } catch {
          // Ignore audio element reset errors
        }
        activeAudioRef.current = null;
      }
    }
    if (isMountedRef.current) {
      setIsSpeaking(false);
    }
  }, []);

  /**
   * Browser SpeechSynthesis Fallback (Contract E7: fallback_browser_tts = true)
   */
  const speakNative = React.useCallback(
    (text: string) => {
      if (typeof window === "undefined" || !window.speechSynthesis) {
        return;
      }
      stopSpeaking();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "hi-IN";
      utterance.rate = 1.0;
      utterance.pitch = 1.0;

      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);

      window.speechSynthesis.speak(utterance);
    },
    [stopSpeaking]
  );

  /**
   * Dispatch spoken text to Contract E7 (/api/v1/voice/tts)
   * Falls back gracefully to browser SpeechSynthesis if fallback_browser_tts is returned or network fails.
   */
  const speakText = React.useCallback(
    async (text: string) => {
      if (!text.trim()) return;

      if (engineMode === "offline_fallback" || offlineMode) {
        speakNative(text);
        return;
      }

      try {
        const response = await apiClient.post<VoiceTtsResponse>("/api/v1/voice/tts", {
          text,
          language: "hi-IN",
        });

        if (response.data.fallback_browser_tts || !response.data.audio_b64) {
          speakNative(text);
          return;
        }

        stopSpeaking();
        const audioSrc = `data:${response.data.mime_type || "audio/wav"};base64,${response.data.audio_b64}`;
        const audio = new Audio(audioSrc);
        activeAudioRef.current = audio;

        audio.onplay = () => setIsSpeaking(true);
        audio.onended = () => {
          setIsSpeaking(false);
          activeAudioRef.current = null;
        };
        audio.onerror = () => {
          setIsSpeaking(false);
          activeAudioRef.current = null;
          speakNative(text);
        };

        await audio.play();
      } catch {
        speakNative(text);
      }
    },
    [engineMode, offlineMode, speakNative, stopSpeaking]
  );

  /**
   * Local deterministic Hinglish + Phonetic offline parser (Zero external API)
   */
  const getOfflineFallbackResponse = React.useCallback(
    async (
      transcriptText: string,
      mode: StoreMode,
      cartSnapshot?: any[]
    ): Promise<VoiceParseResponse> => {
      let catalog = isDemoMode() ? MASTER_SEED_SKUS : [];
      let knownCustomers: string[] = [];
      try {
        const cachedSkus = await dexieDb.skus.toArray();
        if (cachedSkus && cachedSkus.length > 0) {
          catalog = cachedSkus;
        }
        const cachedCust = await getCachedCustomers();
        if (cachedCust && cachedCust.length > 0) {
          knownCustomers = cachedCust.map((c) => c.name);
        }
      } catch {
        // Dexie may be uninitialized in SSR or unit tests
      }

      return parseOfflineTranscript(transcriptText, mode, {
        catalog,
        knownCustomers,
        cartSnapshot,
      });
    },
    []
  );

  /**
   * Parse transcript with Contract E6 (/api/v1/voice/parse)
   */
  const parseTranscript = React.useCallback(
    async (
      transcriptText: string,
      cartSnapshot?: any[]
    ): Promise<VoiceParseResponse> => {
      if (!transcriptText.trim()) {
        return {
          normalized_transcript: "",
          latency_ms: 0,
          engine_mode: engineMode,
          deltas: [],
        };
      }

      const effectiveCartSnapshot =
        cartSnapshot ?? (usePosStore.getState().cartsByMode[activeMode] || []);

      setStoreTranscript(transcriptText);
      setError(null);

      if (offlineMode) {
        const offlineResult = await getOfflineFallbackResponse(
          transcriptText,
          activeMode,
          effectiveCartSnapshot
        );
        setLastResponse(offlineResult);
        setLatencyMs(offlineResult.latency_ms);
        setEngineMode("offline_fallback");
        await optionsRef.current.onParsed?.(offlineResult);
        if (offlineResult.tts_reply_hi) {
          speakNative(offlineResult.tts_reply_hi);
        }
        return offlineResult;
      }

      try {
        const response = await apiClient.post<VoiceParseResponse>(
          "/api/v1/voice/parse",
          {
            mode: activeMode,
            transcript: transcriptText,
            audio_b64: "",
            cart_snapshot: effectiveCartSnapshot,
          }
        );

        const data = response.data;
        setLastResponse(data);
        setLatencyMs(data.latency_ms || 140);
        setEngineMode(data.engine_mode);

        if (data.engine_mode === "offline_fallback") {
          toastOffline({
            message: "100% Offline SQLite Edge Parser - Zero Lag",
          });
        }

        await optionsRef.current.onParsed?.(data);

        if (data.tts_reply_hi) {
          speakText(data.tts_reply_hi);
        }

        return data;
      } catch (err: any) {
        const fallback = await getOfflineFallbackResponse(
          transcriptText,
          activeMode,
          effectiveCartSnapshot
        );
        setLastResponse(fallback);
        setLatencyMs(fallback.latency_ms);
        setEngineMode("offline_fallback");
        setError(err?.message || "Voice parse degraded to offline edge");
        toastOffline({
          message: "Network unavailable - Local Offline Parser active",
        });

        await optionsRef.current.onParsed?.(fallback);
        if (fallback.tts_reply_hi) {
          speakNative(fallback.tts_reply_hi);
        }
        return fallback;
      }
    },
    [
      activeMode,
      engineMode,
      getOfflineFallbackResponse,
      offlineMode,
      setStoreTranscript,
      speakNative,
      speakText,
      toastOffline,
    ]
  );

  /**
   * Handle Clickable Hinglish Demo Chips
   */
  const handleChipClick = React.useCallback(
    async (chip: string, cartSnapshot: any[] = []): Promise<VoiceParseResponse> => {
      setActiveChip(chip);
      return parseTranscript(chip, cartSnapshot);
    },
    [parseTranscript, setActiveChip]
  );

  /**
   * Upload recorded audio to /api/v1/voice/parse (universal cross-browser primary path)
   */
  const uploadAndParseAudio = React.useCallback(
    async (recorded: RecordedAudioResult): Promise<void> => {
      setProcessingState(true);
      setError(null);

      try {
        if (!isMountedRef.current) return;

        const effectiveCartSnapshot =
          usePosStore.getState().cartsByMode[activeMode] || [];

        const response = await apiClient.post<VoiceParseResponse>(
          "/api/v1/voice/parse",
          {
            mode: activeMode,
            audio_b64: recorded.audio_b64,
            audio_mime: recorded.mime_type,
            mime_type: recorded.mime_type,
            transcript: "",
            cart_snapshot: effectiveCartSnapshot,
            language: speechLang,
          }
        );

        if (!isMountedRef.current) return;

        const data = response.data;
        setLastResponse(data);
        setLatencyMs(data.latency_ms || 140);
        setEngineMode(data.engine_mode);

        const normalized = (data.normalized_transcript || "").trim();
        if (normalized) {
          setStoreTranscript(data.normalized_transcript);
          if (data.engine_mode === "offline_fallback") {
            toastOffline({
              message: "100% Offline SQLite Edge Parser - Zero Lag",
            });
          }
          await optionsRef.current.onParsed?.(data);
          if (data.tts_reply_hi) {
            speakText(data.tts_reply_hi);
          }
        } else {
          const msg =
            data.tts_reply_hi ||
            "Could not transcribe voice audio — please speak clearly or type your command below.";
          setError(msg);
          usePosStore.getState().addToast({
            type: "info",
            title: "Voice Input",
            message: msg,
          });
          optionsRef.current.onError?.(new Error(msg));
        }
      } catch (err: any) {
        if (!isMountedRef.current) return;
        const errObj =
          err instanceof Error
            ? err
            : new Error(err?.message || "Voice audio upload failed");
        const msg =
          errObj.message ||
          "Could not analyze voice audio — check connection or type your command below.";
        setError(msg);
        usePosStore.getState().addToast({
          type: "error",
          title: "Voice Processing Error",
          message: msg,
        });
        optionsRef.current.onError?.(errObj);
      } finally {
        setProcessingState(false);
      }
    },
    [activeMode, setProcessingState, setStoreTranscript, speakText, speechLang, toastOffline]
  );

  const uploadAndParseAudioRef = React.useRef(uploadAndParseAudio);
  uploadAndParseAudioRef.current = uploadAndParseAudio;

  /**
   * Starts MobileVoiceRecorder synchronously inside the user's tap/click handler.
   */
  const startRecording = React.useCallback(async () => {
    if (typeof window === "undefined") return;
    if (isProcessingRef.current || isStartingRecordingRef.current) return;
    if (recorderRef.current?.isRecording()) return;

    const isDeviceOffline =
      offlineMode ||
      (typeof navigator !== "undefined" && navigator.onLine === false);
    if (isDeviceOffline) {
      const msg =
        "Offline mode active — type your command or tap a demo chip below.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "offline",
        title: "Voice Recording Offline",
        message: msg,
      });
      optionsRef.current.onError?.(new Error(msg));
      setStoreListening(false);
      return;
    }

    const caps = detectBrowserAudioCapabilities();
    setAudioStatus(caps.status);

    if (caps.status === "https_required" && !caps.hasGetUserMedia) {
      const msg =
        caps.reason ||
        "Mic ke liye HTTPS zaroori hai — localhost ya HTTPS link kholein, ya niche type karein.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "info",
        title: "HTTPS Required for Mic",
        message: msg,
      });
      optionsRef.current.onError?.(new Error(msg));
      setStoreListening(false);
      return;
    }

    if (caps.status === "unsupported") {
      const msg =
        caps.reason ||
        "Microphone recording unsupported in this browser — type your command below.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "info",
        title: "Use Typing Input",
        message: msg,
      });
      optionsRef.current.onError?.(new Error(msg));
      setStoreListening(false);
      return;
    }

    isStartingRecordingRef.current = true;
    setError(null);
    setRmsLevel(0);

    const recorder = new MobileVoiceRecorder({
      maxDurationMs: MAX_RECORDING_MS,
      minBlobBytes: MIN_AUDIO_BLOB_BYTES,
      onRmsLevel: (rms) => {
        if (isMountedRef.current) {
          setRmsLevel(rms);
        }
      },
      onAutoStop: (result) => {
        recorderRef.current = null;
        if (!isMountedRef.current) return;
        setStoreListening(false);
        setRmsLevel(0);
        void uploadAndParseAudioRef.current(result);
      },
      onError: (err) => {
        recorderRef.current = null;
        if (!isMountedRef.current) return;
        setStoreListening(false);
        setRmsLevel(0);
        const msg = err.message || "Microphone recording failed";
        setError(msg);
        usePosStore.getState().addToast({
          type: "info",
          title: "Voice Input",
          message: msg,
        });
        optionsRef.current.onError?.(err);
      },
    });

    recorderRef.current = recorder;

    try {
      await recorder.start();
      if (!isMountedRef.current) {
        recorder.cancel();
        recorderRef.current = null;
        return;
      }
      setStoreListening(true);
    } catch (err: any) {
      recorder.cancel();
      recorderRef.current = null;
      if (!isMountedRef.current) return;
      setStoreListening(false);
      setRmsLevel(0);
      const errName = err?.name || "";
      const msg =
        errName === "NotAllowedError" || errName === "PermissionDeniedError"
          ? "Microphone permission denied — allow mic access or type your command below."
          : errName === "NotFoundError" || errName === "DevicesNotFoundError"
          ? "No microphone found — type your command below."
          : err?.message || "Could not start microphone — type your command below.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "info",
        title: "Voice Input",
        message: msg,
      });
      optionsRef.current.onError?.(err instanceof Error ? err : new Error(msg));
    } finally {
      isStartingRecordingRef.current = false;
    }
  }, [offlineMode, setStoreListening]);

  const parseTranscriptRef = React.useRef(parseTranscript);
  parseTranscriptRef.current = parseTranscript;

  /**
   * Starts Desktop Browser Web Speech API (SpeechRecognition) directly on tap.
   * On fatal runtime errors (network, service-not-allowed, audio-capture), marks
   * Web Speech unavailable for the session so retry/next tap switches cleanly
   * to MobileVoiceRecorder -> Groq/Sarvam API.
   */
  const startWebSpeech = React.useCallback((): boolean => {
    if (typeof window === "undefined") return false;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      webSpeechUnavailableRef.current = true;
      webSpeechPreferredRef.current = false;
      return false;
    }

    if (recognitionRef.current) {
      return true;
    }

    const isDeviceOffline =
      offlineMode ||
      (typeof navigator !== "undefined" && navigator.onLine === false);
    if (isDeviceOffline) {
      const msg =
        "Offline mode active — type your command or tap a demo chip below.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "offline",
        title: "Voice Recording Offline",
        message: msg,
      });
      optionsRef.current.onError?.(new Error(msg));
      setStoreListening(false);
      return true;
    }

    setError(null);
    setRmsLevel(0);
    setEngineMode("web_speech");

    const recognition = new SpeechRec();
    recognition.lang = speechLang || "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    let finalHandled = false;
    recognitionRef.current = recognition;

    recognition.onresult = (event: any) => {
      if (!isMountedRef.current || finalHandled) return;
      let interim = "";
      let finalText = "";
      const results = event?.results;
      if (results && typeof results.length === "number") {
        for (let i = 0; i < results.length; i++) {
          const result = results[i];
          const alt = result?.[0]?.transcript || "";
          if (result?.isFinal) {
            finalText += alt;
          } else {
            interim += alt;
          }
        }
      }

      const display = (finalText || interim).trim();
      if (display) {
        setStoreTranscript(display);
      }

      if (finalText.trim()) {
        finalHandled = true;
        recognitionRef.current = null;
        setStoreListening(false);
        setProcessingState(true);
        void parseTranscriptRef.current(finalText.trim()).finally(() => {
          setProcessingState(false);
        });
      }
    };

    recognition.onerror = (event: any) => {
      const errCode = String(event?.error || "").toLowerCase();
      recognitionRef.current = null;
      if (!isMountedRef.current) return;
      setStoreListening(false);
      setRmsLevel(0);

      if (
        errCode === "network" ||
        errCode === "service-not-allowed" ||
        errCode === "audio-capture"
      ) {
        webSpeechUnavailableRef.current = true;
        webSpeechPreferredRef.current = false;
        setEngineMode("groq_hinglish");
        const msg =
          "Web Speech unavailable — switched to Hinglish AI mic. Tap again to record.";
        setError(msg);
        usePosStore.getState().addToast({
          type: "info",
          title: "Switched to Hinglish AI",
          message: msg,
        });
        optionsRef.current.onError?.(new Error(msg));
        return;
      }

      if (errCode !== "no-speech" && errCode !== "aborted") {
        const msg = `Voice error (${errCode || "unknown"}) — try again or type below.`;
        setError(msg);
        optionsRef.current.onError?.(new Error(msg));
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      if (isMountedRef.current) {
        setStoreListening(false);
      }
    };

    try {
      recognition.start();
      setStoreListening(true);
      return true;
    } catch (err: any) {
      recognitionRef.current = null;
      webSpeechUnavailableRef.current = true;
      webSpeechPreferredRef.current = false;
      setEngineMode("groq_hinglish");
      setStoreListening(false);
      const msg =
        err?.message ||
        "Web Speech failed to start — switched to Hinglish AI mic.";
      setError(msg);
      optionsRef.current.onError?.(err instanceof Error ? err : new Error(msg));
      return false;
    }
  }, [offlineMode, setProcessingState, setStoreListening, setStoreTranscript, speechLang]);

  const stopSpeakingRef = React.useRef(stopSpeaking);
  stopSpeakingRef.current = stopSpeaking;

  // Clean up active recorder, Web Speech recognition & TTS ONLY on actual unmount
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors during unmount
        }
        recognitionRef.current = null;
      }
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      stopSpeakingRef.current();
    };
  }, []);

  const toggleListening = React.useCallback(() => {
    if (isStoreListening) {
      setStoreListening(false);
      setRmsLevel(0);
      if (recognitionRef.current) {
        const activeRec = recognitionRef.current;
        recognitionRef.current = null;
        try {
          activeRec.stop();
        } catch {
          // Ignore stop errors
        }
        return;
      }
      const activeRecorder = recorderRef.current;
      recorderRef.current = null;
      if (activeRecorder) {
        void activeRecorder.stop().then((result) => {
          if (result && isMountedRef.current) {
            void uploadAndParseAudioRef.current(result);
          }
        });
      }
      return;
    }

    if (isProcessingRef.current || isStartingRecordingRef.current) {
      return;
    }

    // Instant Barge-In: immediately cancel any playing TTS before starting capture
    stopSpeaking();

    if (webSpeechUnavailableRef.current) {
      void startRecording();
      return;
    }

    if (webSpeechPreferredRef.current === true) {
      const started = startWebSpeech();
      if (!started) {
        void startRecording();
      }
      return;
    }

    if (webSpeechPreferredRef.current === false) {
      void startRecording();
      return;
    }

    // First tap before mount capability check resolved: resolve once then dispatch
    void shouldPreferWebSpeech().then((prefer) => {
      if (!isMountedRef.current) return;
      if (webSpeechUnavailableRef.current) {
        void startRecording();
        return;
      }
      webSpeechPreferredRef.current = prefer;
      if (prefer) {
        const started = startWebSpeech();
        if (!started) {
          void startRecording();
        }
      } else {
        void startRecording();
      }
    });
  }, [isStoreListening, setStoreListening, startRecording, startWebSpeech, stopSpeaking]);

  return {
    isListening: isStoreListening,
    isProcessing,
    setIsListening: setStoreListening,
    toggleListening,
    transcript: storeTranscript,
    setTranscript: setStoreTranscript,
    engineMode,
    isOfflineFallback: engineMode === "offline_fallback" || offlineMode,
    latencyMs,
    isSpeaking,
    stopSpeaking,
    speakText,
    parseTranscript,
    handleChipClick,
    lastResponse,
    clarification: lastResponse?.clarification || null,
    saltSubstitute: lastResponse?.salt_substitute || null,
    error,
    speechLang,
    setSpeechLang,
    rmsLevel,
    audioStatus,
  };
}
