"use client";

import * as React from "react";
import { useMicVAD } from "@ricky0123/vad-react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { apiClient } from "@/lib/apiClient";
import { dexieDb, getCachedCustomers } from "@/lib/dexieDb";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";
import { parseOfflineTranscript } from "@/lib/offlineVoiceParser";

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

export interface VoiceParseResponse {
  normalized_transcript: string;
  latency_ms: number;
  engine_mode: "cloud" | "offline_fallback";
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

  const [engineMode, setEngineMode] = React.useState<"cloud" | "offline_fallback">(
    offlineMode ? "offline_fallback" : "cloud"
  );
  const [latencyMs, setLatencyMs] = React.useState<number>(140);
  const [isSpeaking, setIsSpeaking] = React.useState<boolean>(false);
  const [lastResponse, setLastResponse] = React.useState<VoiceParseResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const activeAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const recognitionRef = React.useRef<any>(null);
  const finalDispatchedRef = React.useRef<boolean>(false);
  const latestTranscriptRef = React.useRef<string>("");
  const [speechLang, setSpeechLang] = React.useState<"en-IN" | "hi-IN">("en-IN");

  // Sync with store's offlineMode toggle bidirectionally
  React.useEffect(() => {
    setEngineMode(offlineMode ? "offline_fallback" : "cloud");
  }, [offlineMode]);

  /**
   * Barge-in cancellation helper:
   * Instantly stops any active synthetic speech or audio output when user begins talking.
   */
  const stopSpeaking = React.useCallback(() => {
    if (typeof window !== "undefined") {
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel();
      }
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current.currentTime = 0;
        activeAudioRef.current = null;
      }
    }
    setIsSpeaking(false);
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

        // Play base64 audio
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
          // Fallback to native synthesis on audio decode failure
          speakNative(text);
        };

        await audio.play();
      } catch {
        // Safe offline degradation to browser speech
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
      let catalog = MASTER_SEED_SKUS;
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
        const emptyResponse: VoiceParseResponse = {
          normalized_transcript: "",
          latency_ms: 0,
          engine_mode: engineMode,
          deltas: [],
        };
        return emptyResponse;
      }

      const effectiveCartSnapshot =
        cartSnapshot ?? (usePosStore.getState().cartsByMode[activeMode] || []);

      setStoreTranscript(transcriptText);
      setError(null);

      // If already in offlineMode, run local deterministic Hinglish/phonetic parser immediately
      if (offlineMode) {
        const offlineResult = await getOfflineFallbackResponse(
          transcriptText,
          activeMode,
          effectiveCartSnapshot
        );
        setLastResponse(offlineResult);
        setLatencyMs(offlineResult.latency_ms);
        setEngineMode("offline_fallback");
        await options.onParsed?.(offlineResult);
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

        await options.onParsed?.(data);

        // Speak reply if present
        if (data.tts_reply_hi) {
          speakText(data.tts_reply_hi);
        }

        return data;
      } catch (err: any) {
        // Fallback to deterministic local parser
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

        await options.onParsed?.(fallback);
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
      options,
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
   * Silero VAD integration via @ricky0123/vad-react
   */
  const vad = useMicVAD({
    startOnLoad: false,
    onSpeechStart: () => {
      // Barge-in: immediately cancel audio on voice activity
      stopSpeaking();
      setStoreListening(true);
    },
    onSpeechEnd: () => {
      setStoreListening(false);
    },
  });

  /**
   * Browser SpeechRecognition (hi-IN supports Hindi + Hinglish)
   */
  const startSpeechRecognition = React.useCallback(() => {
    if (typeof window === "undefined") return;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      const msg = "Voice dictation unsupported in this browser — type your command below.";
      setError(msg);
      usePosStore.getState().addToast({
        type: "info",
        title: "Use Typing Input",
        message: msg,
      });
      setStoreListening(false);
      return;
    }

    try {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
      }

      const recognition = new SpeechRecognition();
      recognition.lang = speechLang;
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      finalDispatchedRef.current = false;
      latestTranscriptRef.current = "";

      recognition.onstart = () => {
        stopSpeaking(); // Barge-in
        setError(null);
        setStoreListening(true);
      };

      recognition.onresult = (event: any) => {
        const results = Array.from(event.results || []);
        const text = results
          .map((r: any) => r?.[0]?.transcript || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        latestTranscriptRef.current = text;
        setStoreTranscript(text);

        const lastResult: any = results[results.length - 1];
        if (lastResult?.isFinal && text && !finalDispatchedRef.current) {
          finalDispatchedRef.current = true;
          parseTranscript(text);
        }
      };

      recognition.onerror = (event: any) => {
        const errCode = event?.error || "unknown";
        setStoreListening(false);
        if (errCode === "aborted") return;

        const msg =
          errCode === "not-allowed" || errCode === "service-not-allowed"
            ? "Microphone permission denied — type your command below."
            : errCode === "network"
            ? "Browser speech needs internet — type your command below (Offline parser ready)."
            : errCode === "no-speech"
            ? "No speech detected. Try again or type below."
            : `Voice error (${errCode}) — type your command below.`;

        setError(msg);
        usePosStore.getState().addToast({
          type: "info",
          title: "Voice Input",
          message: msg,
        });
      };

      recognition.onend = () => {
        setStoreListening(false);
        if (latestTranscriptRef.current && !finalDispatchedRef.current) {
          finalDispatchedRef.current = true;
          parseTranscript(latestTranscriptRef.current);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setStoreListening(false);
      setError("Could not start microphone — type your command below.");
    }
  }, [parseTranscript, setStoreListening, setStoreTranscript, speechLang, stopSpeaking]);

  const vadRef = React.useRef<any>(null);
  vadRef.current = vad;

  const stopSpeakingRef = React.useRef(stopSpeaking);
  stopSpeakingRef.current = stopSpeaking;

  // Clean up active recognition / VAD / TTS ONLY on actual unmount
  React.useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }
      if (vadRef.current && typeof vadRef.current.pause === "function") {
        try {
          vadRef.current.pause();
        } catch {}
      }
      stopSpeakingRef.current();
    };
  }, []);

  const toggleListening = React.useCallback(() => {
    if (isStoreListening) {
      if (vad && typeof vad.pause === "function") {
        try {
          vad.pause();
        } catch {}
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      setStoreListening(false);
    } else {
      stopSpeaking(); // Barge-in
      startSpeechRecognition();
    }
  }, [isStoreListening, setStoreListening, startSpeechRecognition, stopSpeaking, vad]);

  return {
    isListening: isStoreListening,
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
    vad,
    lastResponse,
    clarification: lastResponse?.clarification || null,
    saltSubstitute: lastResponse?.salt_substitute || null,
    error,
    speechLang,
    setSpeechLang,
  };
}
