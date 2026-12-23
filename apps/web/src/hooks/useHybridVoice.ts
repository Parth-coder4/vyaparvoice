"use client";

import * as React from "react";
import { Capacitor } from "@capacitor/core";
import {
  useVoiceOrb,
  type UseVoiceOrbOptions,
  type VoiceEngineMode,
  type VoiceParseResponse,
} from "@/hooks/useVoiceOrb";
import {
  parseOfflineTranscript,
  type ConfidenceTier,
  type OfflineVoiceParseResult,
  type RetailIntent,
} from "@/lib/offlineVoiceParser";
import {
  MobileVoiceRecorder,
  blobToBase64,
  shouldPreferWebSpeech,
  type RecordedAudioResult,
} from "@/lib/audioRecorder";
import { apiClient, ApiError } from "@/lib/apiClient";
import { dexieDb, getCachedCustomers } from "@/lib/dexieDb";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";
import { isDemoMode } from "@/lib/demoFixtures";
import { usePosStore } from "@/store/posStore";

export const GROQ_MIN_DURATION_MS = 600;
export const GROQ_MIN_SILENCE_RMS = 0.015;

export interface UseHybridVoiceOptions extends UseVoiceOrbOptions {
  /** Top inventory/customer phrases passed as `contextualStrings` on native mobile. */
  contextualStrings?: string[];
  /** Enable on-device recognition when supported by Android/iOS. */
  preferOnDevice?: boolean;
}

export interface HybridVoiceState {
  isNative: boolean;
  isListening: boolean;
  isProcessing: boolean;
  isAiDeepListening: boolean;
  transcript: string;
  engineMode: VoiceEngineMode | "native_speech";
  rmsLevel: number;
  error: string | null;
  quotaNotice: string | null;
  confidenceTier: ConfidenceTier;
  retailIntent: RetailIntent;
  lastParsed: OfflineVoiceParseResult | VoiceParseResponse | null;
  lastAudioUrl: string | null;
  needsAiConfirmation: boolean;
  toggleListening: () => void;
  startAiDeepListen: () => Promise<void>;
  stopAiDeepListen: () => Promise<void>;
  confirmRetryWithAi: () => Promise<void>;
  dismissAiConfirmation: () => void;
  replayLastAudio: () => void;
  parseLocalFirst: (text: string) => Promise<OfflineVoiceParseResult>;
  parseTranscript: (text: string, cartSnapshot?: any[]) => Promise<VoiceParseResponse>;
  handleChipClick: (chip: string, cartSnapshot?: any[]) => Promise<VoiceParseResponse>;
  isOfflineFallback: boolean;
  latencyMs: number;
  audioStatus: ReturnType<typeof useVoiceOrb>["audioStatus"];
  speakText: (text: string) => Promise<void>;
  updateParsedQty: (skuId: string, nextQty: number) => void;
  removeParsedDelta: (skuId: string) => void;
  changeParsedIntent: (intent: RetailIntent) => void;
  clearParsedCustomer: () => void;
}

function isNativePlatformSafe(): boolean {
  try {
    return typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Native-First Hybrid Voice Hook:
 * - Tier 1 (~90% commands, ₹0 API cost):
 *     • Mobile Native (Capacitor): `@capgo/capacitor-speech-recognition` (`hi-IN`, partialResults,
 *       contextualStrings, live audioLevel, optional on-device mode).
 *     • PC Web (Chrome/Edge): Web Speech API via existing `useVoiceOrb`.
 *   Both feed the deterministic Local Retail Parser (`offlineVoiceParser.ts`) FIRST.
 * - Tier 2 (~10% commands, Groq Free-Tier Guard):
 *     On-demand Groq Whisper rescue triggered ONLY on:
 *     (a) explicit "AI Deep Listen" tap,
 *     (b) low-confidence local parse confirmed by user, or
 *     (c) PC browser without Web Speech support.
 *   Discards recordings < 600ms locally and gracefully falls back on HTTP 429 `GROQ_QUOTA_EXCEEDED`.
 */
export function useHybridVoice(options: UseHybridVoiceOptions = {}): HybridVoiceState {
  const storeMode = usePosStore((state) => state.activeMode);
  const activeMode = options.mode ?? storeMode;
  const addToast = usePosStore((state) => state.addToast);

  const orb = useVoiceOrb({
    mode: activeMode,
    onParsed: options.onParsed,
    onError: options.onError,
  });

  const [isNative, setIsNative] = React.useState(false);
  const [nativeListening, setNativeListening] = React.useState(false);
  const [nativeRms, setNativeRms] = React.useState(0);
  const [isAiDeepListening, setIsAiDeepListening] = React.useState(false);
  const [aiProcessing, setAiProcessing] = React.useState(false);
  const [quotaNotice, setQuotaNotice] = React.useState<string | null>(null);
  const [lastAudioUrl, setLastAudioUrl] = React.useState<string | null>(null);
  const [lastParsed, setLastParsed] = React.useState<
    OfflineVoiceParseResult | VoiceParseResponse | null
  >(null);
  const [confidenceTier, setConfidenceTier] = React.useState<ConfidenceTier>("high");
  const [retailIntent, setRetailIntent] = React.useState<RetailIntent>("SALE");
  const [needsAiConfirmation, setNeedsAiConfirmation] = React.useState(false);
  const [nativeEngineLabel, setNativeEngineLabel] = React.useState<
    VoiceEngineMode | "native_speech" | null
  >(null);

  const lastAudioUrlRef = React.useRef<string | null>(null);
  const rescueRecorderRef = React.useRef<MobileVoiceRecorder | null>(null);
  const nativeCapAudioActiveRef = React.useRef(false);
  const nativeAmpIntervalRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const nativeSpeechListenersRef = React.useRef<Array<{ remove: () => Promise<void> }>>([]);
  const speechPluginRef = React.useRef<any>(null);
  const peakRmsRef = React.useRef(0);

  React.useEffect(() => {
    setIsNative(isNativePlatformSafe());
  }, []);

  // Revoke any debug audio blob URL on unmount
  React.useEffect(() => {
    return () => {
      if (lastAudioUrlRef.current) {
        try {
          URL.revokeObjectURL(lastAudioUrlRef.current);
        } catch {
          // Ignore revoke errors
        }
      }
      if (nativeAmpIntervalRef.current) {
        clearInterval(nativeAmpIntervalRef.current);
      }
      nativeSpeechListenersRef.current.forEach((l) => {
        void l.remove().catch(() => {});
      });
      rescueRecorderRef.current?.cancel();
    };
  }, []);

  const setDebugAudioUrl = React.useCallback((blob: Blob | undefined) => {
    if (!blob || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return;
    }
    if (lastAudioUrlRef.current) {
      try {
        URL.revokeObjectURL(lastAudioUrlRef.current);
      } catch {
        // Ignore
      }
    }
    const url = URL.createObjectURL(blob);
    lastAudioUrlRef.current = url;
    setLastAudioUrl(url);
  }, []);

  const replayLastAudio = React.useCallback(() => {
    if (!lastAudioUrlRef.current || typeof Audio === "undefined") return;
    try {
      const audio = new Audio(lastAudioUrlRef.current);
      void audio.play().catch(() => {});
    } catch {
      // Ignore playback errors
    }
  }, []);

  /**
   * Local-First Zero-Cost Indian Retail Parser (runs BEFORE any Render/Groq call).
   */
  const parseLocalFirst = React.useCallback(
    async (text: string): Promise<OfflineVoiceParseResult> => {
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
        // IndexedDB may be unavailable in SSR/tests
      }

      const cartSnapshot = usePosStore.getState().cartsByMode[activeMode] || [];
      const result = parseOfflineTranscript(text, activeMode, {
        catalog,
        knownCustomers,
        cartSnapshot,
      });

      setLastParsed(result);
      setConfidenceTier(result.confidence_tier);
      setRetailIntent(result.retail_intent);
      setNeedsAiConfirmation(result.confidence_tier === "low" && text.trim().length > 0);
      orb.setTranscript(text);

      if (result.confidence_tier === "high") {
        await options.onParsed?.(result);
      }
      return result;
    },
    [activeMode, options, orb]
  );

  const stopNativeSpeech = React.useCallback(async () => {
    const plugin = speechPluginRef.current;
    if (plugin && typeof plugin.stop === "function") {
      try {
        await plugin.stop();
      } catch {
        // Ignore stop errors
      }
    }
    for (const listener of nativeSpeechListenersRef.current) {
      await listener.remove().catch(() => {});
    }
    nativeSpeechListenersRef.current = [];
    setNativeListening(false);
    setNativeRms(0);
  }, []);

  const startNativeSpeech = React.useCallback(async () => {
    try {
      const { SpeechRecognition } = await import("@capgo/capacitor-speech-recognition");
      speechPluginRef.current = SpeechRecognition;

      const available = await SpeechRecognition.available();
      if (!available?.available) {
        addToast({
          type: "info",
          title: "Native Mic Unavailable",
          message: "Switching to AI Deep Listen recording.",
        });
        return false;
      }

      const perm = await SpeechRecognition.requestPermissions();
      if (perm?.speechRecognition !== "granted") {
        addToast({
          type: "error",
          title: "Microphone Permission Denied",
          message: "Allow speech recognition permission in device settings.",
        });
        return false;
      }

      setNativeEngineLabel("native_speech");
      setNativeListening(true);
      setNeedsAiConfirmation(false);
      setQuotaNotice(null);

      let latestText = "";

      const partialListener = await SpeechRecognition.addListener(
        "partialResults",
        (data: { matches?: string[] }) => {
          const match = data?.matches?.[0]?.trim();
          if (match) {
            latestText = match;
            orb.setTranscript(match);
          }
        }
      );
      nativeSpeechListenersRef.current.push(partialListener);

      if (typeof (SpeechRecognition as any).addListener === "function") {
        try {
          const levelListener = await (SpeechRecognition as any).addListener(
            "audioLevel",
            (data: { level?: number; value?: number }) => {
              const raw = Number(data?.level ?? data?.value ?? 0);
              if (Number.isFinite(raw)) {
                setNativeRms(Math.min(1, Math.max(0, raw)));
              }
            }
          );
          nativeSpeechListenersRef.current.push(levelListener);
        } catch {
          // audioLevel listener optional across OS versions
        }
      }

      const startOpts: Record<string, unknown> = {
        language: "hi-IN",
        partialResults: true,
        popup: false,
        maxResults: 2,
      };

      if (options.contextualStrings && options.contextualStrings.length > 0) {
        startOpts.contextualStrings = options.contextualStrings.slice(0, 30);
      }
      if (options.preferOnDevice) {
        startOpts.useOnDeviceRecognition = true;
      }

      await SpeechRecognition.start(startOpts as any);

      // Some plugin versions resolve matches on stop; guard via listener cleanup
      if (latestText) {
        await parseLocalFirst(latestText);
      }
      return true;
    } catch {
      await stopNativeSpeech();
      return false;
    }
  }, [addToast, options.contextualStrings, options.preferOnDevice, orb, parseLocalFirst, stopNativeSpeech]);

  /**
   * Dispatches recorded audio to Render's Groq Rescue endpoint with clean 429 handling.
   */
  const sendToGroqRescue = React.useCallback(
    async (recorded: RecordedAudioResult) => {
      if (recorded.duration_ms < GROQ_MIN_DURATION_MS) {
        addToast({
          type: "info",
          title: "Recording Too Short",
          message: "Hold mic for at least 0.6s and speak clearly.",
        });
        return;
      }

      setAiProcessing(true);
      setQuotaNotice(null);
      setDebugAudioUrl(recorded.audio_blob);

      try {
        const effectiveCartSnapshot = usePosStore.getState().cartsByMode[activeMode] || [];
        const response = await apiClient.post<VoiceParseResponse>("/api/v1/voice/parse", {
          mode: activeMode,
          audio_b64: recorded.audio_b64,
          audio_mime: recorded.mime_type,
          mime_type: recorded.mime_type,
          filename: recorded.filename || "recording.webm",
          transcript: "",
          cart_snapshot: effectiveCartSnapshot,
          language: "hi-IN",
        });

        const data = response.data;
        setLastParsed(data);
        setNativeEngineLabel(data.engine_mode);
        setNeedsAiConfirmation(false);
        setConfidenceTier(data.deltas?.length > 0 ? "high" : "low");

        if (data.normalized_transcript) {
          orb.setTranscript(data.normalized_transcript);
          await options.onParsed?.(data);
        }
      } catch (err: unknown) {
        const isQuota =
          (err instanceof ApiError && err.status === 429) ||
          (err instanceof ApiError && err.code === "GROQ_QUOTA_EXCEEDED") ||
          (err instanceof Error && err.message.includes("GROQ_QUOTA_EXCEEDED"));

        if (isQuota) {
          const msg =
            "AI rescue quota reached — switched back to free on-device/browser speech.";
          setQuotaNotice(msg);
          setNativeEngineLabel(isNative ? "native_speech" : "web_speech");
          addToast({
            type: "info",
            title: "AI Busy — Using Local Speech",
            message: msg,
          });
          return;
        }

        const fallbackErr =
          err instanceof Error ? err : new Error("AI voice rescue failed");
        options.onError?.(fallbackErr);
        addToast({
          type: "error",
          title: "AI Deep Listen Failed",
          message: fallbackErr.message,
        });
      } finally {
        setAiProcessing(false);
      }
    },
    [activeMode, addToast, isNative, options, orb, setDebugAudioUrl]
  );

  const stopAiDeepListen = React.useCallback(async () => {
    setIsAiDeepListening(false);
    setNativeRms(0);

    if (nativeAmpIntervalRef.current) {
      clearInterval(nativeAmpIntervalRef.current);
      nativeAmpIntervalRef.current = null;
    }

    if (nativeCapAudioActiveRef.current) {
      nativeCapAudioActiveRef.current = false;
      try {
        const { CapacitorAudioRecorder } = await import("@capgo/capacitor-audio-recorder");
        const result = await CapacitorAudioRecorder.stopRecording();
        const durationMs = Number(result?.duration ?? 0);
        let rawB64 = "";
        let audioBlob: Blob | undefined = result?.blob;
        let mimeType = "audio/mp4";

        if (!audioBlob && result?.uri) {
          const srcUrl =
            typeof Capacitor.convertFileSrc === "function"
              ? Capacitor.convertFileSrc(result.uri)
              : result.uri;
          const fileResp = await fetch(srcUrl);
          audioBlob = await fileResp.blob();
          mimeType = audioBlob.type || (result.uri.endsWith(".aac") ? "audio/aac" : "audio/mp4");
        } else if (audioBlob?.type) {
          mimeType = audioBlob.type;
        }

        if (audioBlob) {
          rawB64 = await blobToBase64(audioBlob);
        }

        if (rawB64) {
          await sendToGroqRescue({
            audio_b64: rawB64,
            mime_type: mimeType,
            duration_ms: durationMs > 0 ? durationMs : GROQ_MIN_DURATION_MS,
            filename: mimeType.includes("aac") ? "recording.aac" : "recording.m4a",
            audio_blob: audioBlob,
          });
        }
      } catch {
        addToast({
          type: "error",
          title: "Audio Recorder Error",
          message: "Could not stop native audio recording.",
        });
      }
      return;
    }

    const recorder = rescueRecorderRef.current;
    rescueRecorderRef.current = null;
    if (recorder) {
      const result = await recorder.stop();
      if (result) {
        if (peakRmsRef.current > 0 && peakRmsRef.current < GROQ_MIN_SILENCE_RMS) {
          addToast({
            type: "info",
            title: "Silence Detected",
            message: "No speech detected — skipped AI upload to save quota.",
          });
          return;
        }
        await sendToGroqRescue(result);
      }
    }
  }, [addToast, sendToGroqRescue]);

  const startAiDeepListen = React.useCallback(async () => {
    if (isAiDeepListening || aiProcessing) return;
    setQuotaNotice(null);
    setNeedsAiConfirmation(false);
    peakRmsRef.current = 0;

    if (isNative) {
      try {
        const { CapacitorAudioRecorder } = await import("@capgo/capacitor-audio-recorder");
        await CapacitorAudioRecorder.startRecording({
          format: "m4a",
          sampleRate: 16000,
          bitRate: 128000,
          resetToPlaybackOnStop: true,
        });
        nativeCapAudioActiveRef.current = true;
        setIsAiDeepListening(true);
        setNativeEngineLabel("groq_hinglish");

        nativeAmpIntervalRef.current = setInterval(() => {
          void CapacitorAudioRecorder.getCurrentAmplitude()
            .then((res) => {
              const amp = Math.min(1, Math.max(0, Number(res?.value ?? 0)));
              if (amp > peakRmsRef.current) peakRmsRef.current = amp;
              setNativeRms(amp);
            })
            .catch(() => {});
        }, 120);
        return;
      } catch {
        // Fallback to web MediaRecorder if native plugin unavailable
      }
    }

    const recorder = new MobileVoiceRecorder({
      minBlobBytes: 1536,
      minDurationMs: GROQ_MIN_DURATION_MS,
      onRmsLevel: (rms) => {
        if (rms > peakRmsRef.current) peakRmsRef.current = rms;
        setNativeRms(rms);
      },
      onAutoStop: (result) => {
        rescueRecorderRef.current = null;
        setIsAiDeepListening(false);
        setNativeRms(0);
        if (peakRmsRef.current > 0 && peakRmsRef.current < GROQ_MIN_SILENCE_RMS) {
          addToast({
            type: "info",
            title: "Silence Detected",
            message: "No speech detected — skipped AI upload to save quota.",
          });
          return;
        }
        void sendToGroqRescue(result);
      },
      onError: (err) => {
        rescueRecorderRef.current = null;
        setIsAiDeepListening(false);
        setNativeRms(0);
        addToast({
          type: "info",
          title: "Voice Recording",
          message: err.message,
        });
      },
    });

    rescueRecorderRef.current = recorder;
    try {
      await recorder.start();
      setIsAiDeepListening(true);
      setNativeEngineLabel("groq_hinglish");
    } catch (err: unknown) {
      rescueRecorderRef.current = null;
      setIsAiDeepListening(false);
      addToast({
        type: "info",
        title: "Microphone Unavailable",
        message: err instanceof Error ? err.message : "Could not start mic.",
      });
    }
  }, [addToast, aiProcessing, isAiDeepListening, isNative, sendToGroqRescue]);

  const toggleListening = React.useCallback(() => {
    if (isAiDeepListening) {
      void stopAiDeepListen();
      return;
    }

    if (isNative) {
      if (nativeListening) {
        void stopNativeSpeech();
      } else {
        void startNativeSpeech().then((ok) => {
          if (!ok) {
            void startAiDeepListen();
          }
        });
      }
      return;
    }

    // On PC Web, use Web Speech when supported; otherwise route directly to Groq Rescue recorder
    void shouldPreferWebSpeech().then((preferWebSpeech) => {
      if (preferWebSpeech) {
        orb.toggleListening();
      } else {
        void startAiDeepListen();
      }
    });
  }, [
    isAiDeepListening,
    isNative,
    nativeListening,
    orb,
    startAiDeepListen,
    startNativeSpeech,
    stopAiDeepListen,
    stopNativeSpeech,
  ]);

  const confirmRetryWithAi = React.useCallback(async () => {
    setNeedsAiConfirmation(false);
    await startAiDeepListen();
  }, [startAiDeepListen]);

  const dismissAiConfirmation = React.useCallback(() => {
    setNeedsAiConfirmation(false);
  }, []);

  const updateParsedQty = React.useCallback((skuId: string, nextQty: number) => {
    setLastParsed((prev) => {
      if (!prev) return prev;
      const nextDeltas = prev.deltas.map((d) =>
        d.sku_id === skuId
          ? {
              ...d,
              qty_input: nextQty,
              line_total_paise: Math.round(nextQty * d.unit_price_paise),
            }
          : d
      );
      return { ...prev, deltas: nextDeltas };
    });
  }, []);

  const removeParsedDelta = React.useCallback((skuId: string) => {
    setLastParsed((prev) => {
      if (!prev) return prev;
      return { ...prev, deltas: prev.deltas.filter((d) => d.sku_id !== skuId) };
    });
  }, []);

  const changeParsedIntent = React.useCallback((intent: RetailIntent) => {
    setRetailIntent(intent);
    setLastParsed((prev) => {
      if (!prev) return prev;
      const payment_mode = intent === "CREDIT" ? "udhaar" : "cash";
      return { ...prev, payment_mode };
    });
  }, []);

  const clearParsedCustomer = React.useCallback(() => {
    setLastParsed((prev) => (prev ? { ...prev, customer_name: null } : prev));
  }, []);

  return {
    isNative,
    isListening: nativeListening || isAiDeepListening || orb.isListening,
    isProcessing: aiProcessing || orb.isProcessing,
    isAiDeepListening,
    transcript: orb.transcript,
    engineMode: nativeEngineLabel ?? orb.engineMode,
    rmsLevel: nativeListening || isAiDeepListening ? nativeRms : orb.rmsLevel,
    error: orb.error,
    quotaNotice,
    confidenceTier,
    retailIntent,
    lastParsed,
    lastAudioUrl,
    needsAiConfirmation,
    toggleListening,
    startAiDeepListen,
    stopAiDeepListen,
    confirmRetryWithAi,
    dismissAiConfirmation,
    replayLastAudio,
    parseLocalFirst,
    parseTranscript: orb.parseTranscript,
    handleChipClick: orb.handleChipClick,
    isOfflineFallback: orb.isOfflineFallback,
    latencyMs: orb.latencyMs,
    audioStatus: orb.audioStatus,
    speakText: orb.speakText,
    updateParsedQty,
    removeParsedDelta,
    changeParsedIntent,
    clearParsedCustomer,
  };
}
