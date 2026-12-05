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

export const PREFERRED_AUDIO_MIMES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

export const MIN_AUDIO_BLOB_BYTES = 400;
export const MAX_RECORDING_MS = 10000;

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

export function pickSupportedAudioMime(): string {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return "";
  }
  for (const mime of PREFERRED_AUDIO_MIMES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore invalid MIME query errors on older engines
    }
  }
  return "";
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === "function") {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () =>
      reject(reader.error || new Error("Failed to read recorded audio"));
    reader.readAsDataURL(blob);
  });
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
  const [isProcessing, setIsProcessing] = React.useState<boolean>(false);
  const [lastResponse, setLastResponse] = React.useState<VoiceParseResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const activeAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const recognitionRef = React.useRef<any>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const mediaStreamRef = React.useRef<MediaStream | null>(null);
  const audioChunksRef = React.useRef<Blob[]>([]);
  const recordTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isStartingRecordingRef = React.useRef<boolean>(false);
  const isProcessingRef = React.useRef<boolean>(false);
  const isMountedRef = React.useRef<boolean>(true);
  const justUnlockedSpeechRef = React.useRef<boolean>(false);
  const finalDispatchedRef = React.useRef<boolean>(false);
  const latestTranscriptRef = React.useRef<string>("");
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const isSpeakingRef = React.useRef(isSpeaking);
  isSpeakingRef.current = isSpeaking;
  const [speechLang, setSpeechLang] = React.useState<"en-IN" | "hi-IN">("en-IN");

  const setProcessingState = React.useCallback((next: boolean) => {
    isProcessingRef.current = next;
    if (isMountedRef.current) {
      setIsProcessing(next);
    }
  }, []);

  const releaseMediaResources = React.useCallback(() => {
    if (recordTimerRef.current) {
      clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
  }, []);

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
   * Encode recorded audio blob and upload to /api/v1/voice/parse (Groq Whisper ASR + parser)
   */
  const uploadAndParseAudio = React.useCallback(
    async (audioBlob: Blob, audioMime: string): Promise<void> => {
      setProcessingState(true);
      setError(null);

      try {
        const audioBase64 = await blobToBase64(audioBlob);
        if (!isMountedRef.current) return;

        const effectiveCartSnapshot =
          usePosStore.getState().cartsByMode[activeMode] || [];

        const response = await apiClient.post<VoiceParseResponse>(
          "/api/v1/voice/parse",
          {
            audio_b64: audioBase64,
            audio_mime: audioMime,
            transcript: "",
            mode: activeMode,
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

  /**
   * MediaRecorder fallback capture for mobile browsers and non-Chrome/Edge desktop browsers
   */
  const startRecording = React.useCallback(async () => {
    if (typeof window === "undefined") return;
    if (isProcessingRef.current || isStartingRecordingRef.current) return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      return;
    }

    const wasUnlockingSpeech = justUnlockedSpeechRef.current;
    justUnlockedSpeechRef.current = false;
    if (
      !wasUnlockingSpeech &&
      (isSpeakingRef.current ||
        (typeof window !== "undefined" && Boolean(window.speechSynthesis?.speaking)))
    ) {
      stopSpeaking();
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
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      const msg =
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

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {}
        });
        return;
      }

      mediaStreamRef.current = stream;
      const mimeType = pickSupportedAudioMime();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      audioChunksRef.current = [];
      let hadRecorderError = false;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = (event: any) => {
        hadRecorderError = true;
        releaseMediaResources();
        if (!isMountedRef.current) return;
        setStoreListening(false);
        const detail =
          event?.error?.message || event?.message || "Microphone recording failed";
        const msg = `${detail} — please try again or type your command below.`;
        setError(msg);
        usePosStore.getState().addToast({
          type: "error",
          title: "Microphone Error",
          message: msg,
        });
        optionsRef.current.onError?.(new Error(msg));
      };

      recorder.onstop = async () => {
        const chunks = audioChunksRef.current;
        const recMime = recorder.mimeType || mimeType || "audio/webm";
        releaseMediaResources();
        if (!isMountedRef.current) return;
        setStoreListening(false);
        if (hadRecorderError) return;

        const audioBlob = new Blob(chunks, { type: recMime });
        if (audioBlob.size < MIN_AUDIO_BLOB_BYTES) {
          const msg =
            "Recording too short — please speak clearly or type your command below.";
          setError(msg);
          usePosStore.getState().addToast({
            type: "info",
            title: "No Speech Captured",
            message: msg,
          });
          optionsRef.current.onError?.(new Error(msg));
          return;
        }

        await uploadAndParseAudio(audioBlob, audioBlob.type || recMime);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setStoreListening(true);

      if (recordTimerRef.current) {
        clearTimeout(recordTimerRef.current);
      }
      recordTimerRef.current = setTimeout(() => {
        recordTimerRef.current = null;
        if (mediaRecorderRef.current === recorder && recorder.state === "recording") {
          try {
            recorder.stop();
          } catch {}
        }
      }, MAX_RECORDING_MS);
    } catch (err: any) {
      releaseMediaResources();
      if (!isMountedRef.current) return;
      setStoreListening(false);
      const errName = err?.name || "";
      const msg =
        errName === "NotAllowedError" || errName === "PermissionDeniedError"
          ? "Microphone permission denied — allow mic access or type your command below."
          : errName === "NotFoundError" || errName === "DevicesNotFoundError"
          ? "No microphone found — type your command below."
          : "Could not start microphone — type your command below.";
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
  }, [
    offlineMode,
    releaseMediaResources,
    setStoreListening,
    stopSpeaking,
    uploadAndParseAudio,
  ]);

  const startRecordingRef = React.useRef(startRecording);
  startRecordingRef.current = startRecording;

  /**
   * Browser SpeechRecognition (hi-IN supports Hindi + Hinglish)
   */
  const startSpeechRecognition = React.useCallback(() => {
    if (typeof window === "undefined") return;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      void startRecordingRef.current();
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
        if (recognitionRef.current !== recognition) return;
        stopSpeaking(); // Barge-in
        setError(null);
        setStoreListening(true);
      };

      recognition.onresult = (event: any) => {
        if (recognitionRef.current !== recognition) return;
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
        if (recognitionRef.current !== recognition) return;
        const errCode = event?.error || "unknown";
        setStoreListening(false);
        if (errCode === "aborted") {
          recognitionRef.current = null;
          return;
        }

        if (
          errCode === "network" ||
          errCode === "service-not-allowed" ||
          errCode === "audio-capture"
        ) {
          recognitionRef.current = null;
          void startRecordingRef.current();
          return;
        }

        const msg =
          errCode === "not-allowed"
            ? "Microphone permission denied — type your command below."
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
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        setStoreListening(false);
        if (latestTranscriptRef.current && !finalDispatchedRef.current) {
          finalDispatchedRef.current = true;
          parseTranscript(latestTranscriptRef.current);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setStoreListening(false);
      void startRecordingRef.current();
    }
  }, [parseTranscript, setStoreListening, setStoreTranscript, speechLang, stopSpeaking]);

  const vadRef = React.useRef<any>(null);
  vadRef.current = vad;

  const stopSpeakingRef = React.useRef(stopSpeaking);
  stopSpeakingRef.current = stopSpeaking;

  const releaseMediaResourcesRef = React.useRef(releaseMediaResources);
  releaseMediaResourcesRef.current = releaseMediaResources;

  // Clean up active recognition / MediaRecorder / VAD / TTS ONLY on actual unmount
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      releaseMediaResourcesRef.current();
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
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      setStoreListening(false);
      return;
    }

    if (isProcessingRef.current || isStartingRecordingRef.current) {
      return;
    }

    const activelySpeaking =
      isSpeakingRef.current ||
      (typeof window !== "undefined" && Boolean(window.speechSynthesis?.speaking));

    if (activelySpeaking) {
      stopSpeaking();
      justUnlockedSpeechRef.current = false;
    } else if (
      typeof window !== "undefined" &&
      window.speechSynthesis &&
      typeof SpeechSynthesisUtterance !== "undefined"
    ) {
      try {
        const unlock = new SpeechSynthesisUtterance("");
        unlock.volume = 0;
        window.speechSynthesis.speak(unlock);
        justUnlockedSpeechRef.current = true;
      } catch {
        justUnlockedSpeechRef.current = false;
      }
    }

    if (isChromeDesktopBrowser()) {
      justUnlockedSpeechRef.current = false;
      startSpeechRecognition();
    } else {
      void startRecording();
    }
  }, [
    isStoreListening,
    setStoreListening,
    startRecording,
    startSpeechRecognition,
    stopSpeaking,
    vad,
  ]);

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
    vad,
    lastResponse,
    clarification: lastResponse?.clarification || null,
    saltSubstitute: lastResponse?.salt_substitute || null,
    error,
    speechLang,
    setSpeechLang,
  };
}
