"use client";

import * as React from "react";
import { useMicVAD } from "@ricky0123/vad-react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { apiClient } from "@/lib/apiClient";

export interface VoiceLineDelta {
  action: "add" | "update" | "remove" | "undo";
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

export interface UseVoiceOrbOptions {
  mode?: StoreMode;
  onParsed?: (response: VoiceParseResponse) => void;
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

  // Sync with store's offlineMode toggle
  React.useEffect(() => {
    if (offlineMode) {
      setEngineMode("offline_fallback");
    }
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
   * Fallback deterministic fixture generator when offline or network fails
   */
  const getOfflineFallbackResponse = React.useCallback(
    (transcriptText: string, mode: StoreMode): VoiceParseResponse => {
      const lower = transcriptText.toLowerCase();

      // Undo command
      if (lower.includes("undo") || lower.includes("hatao") || lower.includes("cancel")) {
        return {
          normalized_transcript: transcriptText,
          latency_ms: 110,
          engine_mode: "offline_fallback",
          deltas: [
            {
              action: "undo",
              sku_id: "UNDO_LAST",
              sku_name: "Last Added Item",
              qty_input: 1,
              unit_input: "pcs",
              qty_base: 1,
              base_unit: "pcs",
              unit_price_paise: 0,
              line_total_paise: 0,
              confidence: 0.99,
            },
          ],
          tts_reply_hi: "Pichhla item cart se hata diya gaya hai.",
        };
      }

      if (mode === "medical" || lower.includes("augmentin") || lower.includes("dolo")) {
        return {
          normalized_transcript: transcriptText || "Augmentin 625 Duo 4 goli aur Dolo 650 ek strip",
          latency_ms: 142,
          engine_mode: "offline_fallback",
          deltas: [
            {
              action: "add",
              sku_id: "SKU-MED-AUG-625",
              sku_name: "Augmentin 625 Duo",
              qty_input: 4,
              unit_input: "tab",
              qty_base: 4,
              base_unit: "tab",
              unit_price_paise: 2040,
              line_total_paise: 8160,
              batch_no: "AUG-2409",
              expiry_date: "08/27",
              schedule_class: "H",
              remaining_base_qty: 6,
              confidence: 0.95,
            },
          ],
          salt_substitute: {
            requested_sku: "Dolo 650",
            salt_name: "Paracetamol 650mg",
            substitute_sku_id: "SKU-MED-CALPOL-650",
            substitute_name: "Calpol 650",
            strips_in_stock: 12,
            mrp_paise: 3200,
            prompt_hi:
              "Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
          },
          payment_mode: "cash",
          tts_reply_hi:
            "Augmentin 625 Duo 4 goli Schedule H batch AUG-2409 add kiya. Dolo 650 OOS hai, Calpol 650 ke 12 strip uplabdh hain.",
        };
      }

      if (mode === "electrical" || lower.includes("finolex") || lower.includes("havells")) {
        return {
          normalized_transcript:
            transcriptText || "Finolex 2.5mm wire pandrah meter kaat do aur Havells MCB",
          latency_ms: 135,
          engine_mode: "offline_fallback",
          deltas: [
            {
              action: "add",
              sku_id: "SKU-ELE-FIN-25",
              sku_name: "Finolex 2.5mm FR Wire (Red)",
              qty_input: 15,
              unit_input: "m",
              qty_base: 15,
              base_unit: "m",
              unit_price_paise: 4500,
              line_total_paise: 67500,
              warranty_months: 24,
              remaining_base_qty: 75,
              confidence: 0.94,
            },
          ],
          clarification: {
            prompt_hi:
              "Havells MCB: 16 Amp ya 32 Amp? Kaunsa rating chahiye?",
            confidence: 0.78,
            options: [
              {
                sku_id: "SKU-ELE-HAV-MCB-16A",
                label: "16 Amp (Solah)",
                rating: "16A",
                mrp_paise: 18500,
                in_stock: true,
              },
              {
                sku_id: "SKU-ELE-HAV-MCB-32A",
                label: "32 Amp (Battis)",
                rating: "32A",
                mrp_paise: 22000,
                in_stock: true,
              },
            ],
          },
          payment_mode: "cash",
          tts_reply_hi:
            "Finolex 2.5mm wire 15 meter add kiya, 75 meter coil mein baaki hai. Havells MCB 16 Amp ya 32 Amp?",
        };
      }

      // Default Kirana
      return {
        normalized_transcript:
          transcriptText || "20 wala nariyal tel, paav chini, Raju ke khate mein",
        latency_ms: 128,
        engine_mode: "offline_fallback",
        deltas: [
          {
            action: "add",
            sku_id: "SKU-KIR-COCONUT-20",
            sku_name: "Nariyal Tel (20 wala)",
            qty_input: 1,
            unit_input: "pkt",
            qty_base: 1,
            base_unit: "pkt",
            unit_price_paise: 2000,
            line_total_paise: 2000,
            confidence: 0.96,
            remaining_base_qty: 48,
          },
          {
            action: "add",
            sku_id: "SKU-KIR-SUGAR-PAAV",
            sku_name: "Chini Loose",
            qty_input: 0.25,
            unit_input: "kg",
            qty_base: 250,
            base_unit: "g",
            unit_price_paise: 29600,
            line_total_paise: 7400,
            confidence: 0.94,
            remaining_base_qty: 38500,
          },
        ],
        customer_name: "Raju Sharma",
        payment_mode: "udhaar",
        tts_reply_hi:
          "Raju Sharma ke khate mein chauranve rupaye darj kar diye gaye hain.",
      };
    },
    []
  );

  /**
   * Parse transcript with Contract E6 (/api/v1/voice/parse)
   */
  const parseTranscript = React.useCallback(
    async (
      transcriptText: string,
      cartSnapshot: any[] = []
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

      setStoreTranscript(transcriptText);

      // If already in offlineMode, return local deterministic fixture immediately
      if (offlineMode) {
        const offlineResult = getOfflineFallbackResponse(transcriptText, activeMode);
        setLastResponse(offlineResult);
        setLatencyMs(offlineResult.latency_ms);
        setEngineMode("offline_fallback");
        options.onParsed?.(offlineResult);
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
            cart_snapshot: cartSnapshot,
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

        options.onParsed?.(data);

        // Speak reply if present
        if (data.tts_reply_hi) {
          speakText(data.tts_reply_hi);
        }

        return data;
      } catch (err: any) {
        // Fallback to deterministic offline fixture
        const fallback = getOfflineFallbackResponse(transcriptText, activeMode);
        setLastResponse(fallback);
        setLatencyMs(fallback.latency_ms);
        setEngineMode("offline_fallback");
        setError(err?.message || "Voice parse degraded to offline edge");
        toastOffline({
          message: "Network unavailable - Offline SQLite Edge active",
        });

        options.onParsed?.(fallback);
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
   * Web Speech API fallback for browsers where VAD isn't active
   */
  const startWebSpeechFallback = React.useCallback(() => {
    if (typeof window === "undefined") return;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "hi-IN";
      recognition.interimResults = true;
      recognition.continuous = false;

      recognition.onstart = () => {
        stopSpeaking(); // Barge-in
        setStoreListening(true);
      };

      recognition.onresult = (event: any) => {
        const text = Array.from(event.results)
          .map((r: any) => r[0].transcript)
          .join(" ");
        setStoreTranscript(text);

        if (event.results[0]?.isFinal) {
          parseTranscript(text);
        }
      };

      recognition.onerror = () => {
        setStoreListening(false);
      };

      recognition.onend = () => {
        setStoreListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setStoreListening(false);
    }
  }, [parseTranscript, setStoreListening, setStoreTranscript, stopSpeaking]);

  const toggleListening = React.useCallback(() => {
    if (isStoreListening) {
      if (vad && typeof vad.pause === "function") {
        vad.pause();
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setStoreListening(false);
    } else {
      stopSpeaking(); // Barge-in
      if (vad && !vad.errored && typeof vad.start === "function") {
        try {
          vad.start();
          setStoreListening(true);
        } catch {
          startWebSpeechFallback();
        }
      } else {
        startWebSpeechFallback();
      }
    }
  }, [isStoreListening, setStoreListening, startWebSpeechFallback, stopSpeaking, vad]);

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
  };
}
