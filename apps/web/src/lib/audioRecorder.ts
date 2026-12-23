"use client";

export type AudioCapabilityStatus = "ready" | "https_required" | "unsupported";

export interface BrowserAudioCapabilities {
  status: AudioCapabilityStatus;
  isSecureContext: boolean;
  hasGetUserMedia: boolean;
  hasMediaRecorder: boolean;
  mimeType: string;
  reason?: string;
}

export interface RecordedAudioResult {
  audio_b64: string;
  mime_type: string;
  duration_ms: number;
  filename?: string;
  audio_blob?: Blob;
}

export interface MobileVoiceRecorderOptions {
  onRmsLevel?: (rms: number) => void;
  onAutoStop?: (result: RecordedAudioResult) => void;
  onError?: (error: Error) => void;
  maxDurationMs?: number;
  silenceDurationMs?: number;
  minBlobBytes?: number;
  minDurationMs?: number;
  audioBitsPerSecond?: number;
}

export const SUPPORTED_AUDIO_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

export const DEFAULT_MAX_RECORDING_MS = 10000;
export const DEFAULT_SILENCE_DURATION_MS = 1300;
export const DEFAULT_MIN_BLOB_BYTES = 400;
export const DEFAULT_MIN_DURATION_MS = 0;
export const DEFAULT_AUDIO_BITS_PER_SECOND = 128000;

/**
 * Returns the first MediaRecorder-supported audio MIME type in priority order.
 */
export function getSupportedAudioMimeType(): string {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return "";
  }
  for (const mime of SUPPORTED_AUDIO_MIME_TYPES) {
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

/**
 * Detects browser secure-context and Web Audio / MediaRecorder capabilities.
 * Returns explicit "https_required" when not in a secure context so the UI
 * can show clear Hinglish HTTPS guidance.
 */
export function detectBrowserAudioCapabilities(): BrowserAudioCapabilities {
  if (typeof window === "undefined") {
    return {
      status: "unsupported",
      isSecureContext: false,
      hasGetUserMedia: false,
      hasMediaRecorder: false,
      mimeType: "",
      reason: "Browser environment unavailable.",
    };
  }

  const isSecureContext = Boolean(window.isSecureContext);
  const hasGetUserMedia =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function";
  const hasMediaRecorder = typeof MediaRecorder !== "undefined";
  const mimeType = getSupportedAudioMimeType();

  if (!isSecureContext) {
    return {
      status: "https_required",
      isSecureContext: false,
      hasGetUserMedia,
      hasMediaRecorder,
      mimeType,
      reason:
        "Mic ke liye HTTPS zaroori hai — localhost ya HTTPS link kholein, ya niche type karein.",
    };
  }

  if (!hasGetUserMedia || !hasMediaRecorder) {
    return {
      status: "unsupported",
      isSecureContext: true,
      hasGetUserMedia,
      hasMediaRecorder,
      mimeType,
      reason:
        "Is browser mein mic recording supported nahi hai — niche type karein.",
    };
  }

  return {
    status: "ready",
    isSecureContext: true,
    hasGetUserMedia: true,
    hasMediaRecorder: true,
    mimeType,
  };
}

/**
 * Returns true ONLY when the browser Web Speech API should be used as the primary
 * voice capture path (Desktop Chrome / Edge / Chromium with SpeechRecognition):
 *  (a) window.SpeechRecognition or window.webkitSpeechRecognition exists,
 *  (b) NOT a mobile device (checks navigator.userAgentData?.mobile, mobile UA regex, iPadOS touch UA), AND
 *  (c) NOT Brave browser (!(navigator.brave && await navigator.brave.isBrave())).
 * Returns false on all mobile browsers, Brave, Firefox, and Safari so they stay on MobileVoiceRecorder -> Groq/Sarvam.
 */
export async function shouldPreferWebSpeech(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }

  const hasSpeechRec = Boolean(
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  );
  if (!hasSpeechRec) {
    return false;
  }

  if ((navigator as any).userAgentData?.mobile === true) {
    return false;
  }

  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return false;
  }
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) {
    return false;
  }
  if (/Firefox\//i.test(ua) || /OPR\//i.test(ua) || /Vivaldi\//i.test(ua) || /SamsungBrowser/i.test(ua)) {
    return false;
  }
  // Exclude Safari (desktop Safari lacks reliable continuous Hinglish Web Speech API)
  if (!/(Chrome|Chromium|Edg)\//i.test(ua)) {
    return false;
  }

  const braveApi = (navigator as any).brave;
  if (braveApi && typeof braveApi.isBrave === "function") {
    try {
      const isBrave = await braveApi.isBrave();
      if (isBrave) {
        return false;
      }
    } catch {
      return false;
    }
  } else if (braveApi) {
    return false;
  }

  return true;
}

/**
 * Converts a recorded audio Blob into a base64 string without data-URL prefix.
 */
export async function blobToBase64(blob: Blob): Promise<string> {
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

/**
 * Cross-browser mobile & desktop voice recorder with synchronous gesture-unlock,
 * Web Audio preprocessing graph, live RMS level callback, and auto-silence VAD.
 */
export class MobileVoiceRecorder {
  private readonly options: MobileVoiceRecorderOptions;
  private readonly maxDurationMs: number;
  private readonly silenceDurationMs: number;
  private readonly minBlobBytes: number;
  private readonly minDurationMs: number;
  private readonly audioBitsPerSecond: number;

  private audioContext: AudioContext | null = null;
  private rawStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mimeType = "";
  private startedAtMs = 0;

  private vadIntervalId: ReturnType<typeof setInterval> | null = null;
  private maxTimerId: ReturnType<typeof setTimeout> | null = null;

  private isStopping = false;
  private isCancelled = false;
  private stopPromise: Promise<RecordedAudioResult | null> | null = null;
  private resolveStop: ((result: RecordedAudioResult | null) => void) | null = null;

  constructor(options: MobileVoiceRecorderOptions = {}) {
    this.options = options;
    this.maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_RECORDING_MS;
    this.silenceDurationMs =
      options.silenceDurationMs ?? DEFAULT_SILENCE_DURATION_MS;
    this.minBlobBytes = options.minBlobBytes ?? DEFAULT_MIN_BLOB_BYTES;
    this.minDurationMs = options.minDurationMs ?? DEFAULT_MIN_DURATION_MS;
    this.audioBitsPerSecond =
      options.audioBitsPerSecond ?? DEFAULT_AUDIO_BITS_PER_SECOND;
  }

  public isRecording(): boolean {
    return (
      this.mediaRecorder !== null &&
      this.mediaRecorder.state === "recording" &&
      !this.isStopping &&
      !this.isCancelled
    );
  }

  /**
   * Synchronously initializes/resumes AudioContext and initiates getUserMedia
   * inside the caller's click/tap handler before any await (fixes iOS Safari &
   * Android Chrome gesture lock).
   */
  public async start(): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      typeof navigator.mediaDevices?.getUserMedia !== "function" ||
      typeof MediaRecorder === "undefined"
    ) {
      throw new Error(
        "Microphone recording unsupported in this browser — type your command below."
      );
    }

    this.isStopping = false;
    this.isCancelled = false;
    this.chunks = [];

    // 1. Synchronous AudioContext creation + resume inside user gesture
    const AudioCtx =
      typeof window !== "undefined"
        ? window.AudioContext || (window as any).webkitAudioContext
        : undefined;

    if (typeof AudioCtx === "function") {
      try {
        const ctx: AudioContext = new AudioCtx();
        this.audioContext = ctx;
        if (ctx.state === "suspended" && typeof ctx.resume === "function") {
          void ctx.resume().catch(() => {});
        }
      } catch {
        this.audioContext = null;
      }
    }

    // 2. Synchronous getUserMedia call inside user gesture (before any await)
    const streamPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    const stream = await streamPromise;
    if (this.isCancelled) {
      this.stopStreamTracks(stream);
      this.cleanup();
      return;
    }

    this.rawStream = stream;

    // 3. Build Web Audio preprocessing graph:
    // MediaStreamSource -> BiquadFilterNode (highpass 80Hz) -> DynamicsCompressorNode -> AnalyserNode -> MediaStreamDestination
    let recordingStream: MediaStream = stream;
    const ctx = this.audioContext;
    if (
      ctx &&
      typeof ctx.createMediaStreamSource === "function" &&
      typeof ctx.createMediaStreamDestination === "function"
    ) {
      try {
        if (ctx.state === "suspended" && typeof ctx.resume === "function") {
          await ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const highpass = ctx.createBiquadFilter();
        highpass.type = "highpass";
        highpass.frequency.value = 80;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -24;
        compressor.knee.value = 18;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.2;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.4;
        this.analyser = analyser;

        const destination = ctx.createMediaStreamDestination();

        source.connect(highpass);
        highpass.connect(compressor);
        compressor.connect(analyser);
        analyser.connect(destination);

        if (destination.stream && destination.stream.getAudioTracks().length > 0) {
          recordingStream = destination.stream;
        }
      } catch {
        // Fallback to raw stream if Web Audio graph construction fails
        this.analyser = null;
        recordingStream = stream;
      }
    }

    // 4. Initialize MediaRecorder
    const preferredMime = getSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      const recorderOptions: MediaRecorderOptions = preferredMime
        ? { mimeType: preferredMime, audioBitsPerSecond: this.audioBitsPerSecond }
        : { audioBitsPerSecond: this.audioBitsPerSecond };
      recorder = new MediaRecorder(recordingStream, recorderOptions);
    } catch {
      try {
        recorder = preferredMime
          ? new MediaRecorder(recordingStream, { mimeType: preferredMime })
          : new MediaRecorder(recordingStream);
      } catch {
        recorder = new MediaRecorder(recordingStream);
      }
    }

    this.mimeType = recorder.mimeType || preferredMime || "audio/webm";
    this.mediaRecorder = recorder;
    this.startedAtMs = Date.now();

    let hadError = false;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    recorder.onerror = (event: any) => {
      hadError = true;
      const detail =
        event?.error?.message || event?.message || "Microphone recording failed";
      const err = new Error(detail);
      this.cleanup();
      this.resolveStop?.(null);
      this.resolveStop = null;
      this.options.onError?.(err);
    };

    recorder.onstop = async () => {
      const durationMs = Math.max(0, Date.now() - this.startedAtMs);
      const recordedChunks = this.chunks.slice();
      const recMime = recorder.mimeType || this.mimeType || "audio/webm";
      const wasCancelled = this.isCancelled;
      const wasManualStop = this.stopPromise !== null;

      this.cleanup();

      if (wasCancelled || hadError) {
        this.resolveStop?.(null);
        this.resolveStop = null;
        return;
      }

      const blob = new Blob(recordedChunks, { type: recMime });
      if (
        blob.size < this.minBlobBytes ||
        (this.minDurationMs > 0 && durationMs < this.minDurationMs)
      ) {
        const err = new Error(
          "Recording too short — please speak clearly or type your command below."
        );
        this.resolveStop?.(null);
        this.resolveStop = null;
        this.options.onError?.(err);
        return;
      }

      try {
        const audio_b64 = await blobToBase64(blob);
        const effectiveMime = blob.type || recMime;
        const filename = effectiveMime.includes("mp4")
          ? "recording.m4a"
          : effectiveMime.includes("ogg")
            ? "recording.ogg"
            : "recording.webm";
        const result: RecordedAudioResult = {
          audio_b64,
          mime_type: effectiveMime,
          duration_ms: durationMs,
          filename,
          audio_blob: blob,
        };
        if (wasManualStop) {
          this.resolveStop?.(result);
          this.resolveStop = null;
        } else {
          this.options.onAutoStop?.(result);
        }
      } catch (err: any) {
        const errObj =
          err instanceof Error ? err : new Error("Failed to encode audio");
        this.resolveStop?.(null);
        this.resolveStop = null;
        this.options.onError?.(errObj);
      }
    };

    recorder.start();

    // 5. Start RMS meter + Auto-Silence VAD loop
    this.startVadLoop();

    // 6. Safety max-duration timer
    this.maxTimerId = setTimeout(() => {
      this.maxTimerId = null;
      if (this.isRecording()) {
        this.triggerAutoStop();
      }
    }, this.maxDurationMs);
  }

  /**
   * Manually stops recording and resolves with the encoded audio result.
   */
  public stop(): Promise<RecordedAudioResult | null> {
    if (this.stopPromise) {
      return this.stopPromise;
    }

    if (!this.mediaRecorder || this.mediaRecorder.state === "inactive") {
      this.cleanup();
      return Promise.resolve(null);
    }

    this.isStopping = true;
    this.stopVadAndTimers();

    this.stopPromise = new Promise<RecordedAudioResult | null>((resolve) => {
      this.resolveStop = resolve;
    });

    try {
      this.mediaRecorder.stop();
    } catch {
      this.cleanup();
      this.resolveStop?.(null);
      this.resolveStop = null;
    }

    return this.stopPromise;
  }

  /**
   * Immediately aborts recording and discards captured audio without emitting callbacks.
   */
  public cancel(): void {
    this.isCancelled = true;
    this.isStopping = true;
    this.stopVadAndTimers();

    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        // Ignore stop errors during cancel
      }
    }

    this.cleanup();
    this.resolveStop?.(null);
    this.resolveStop = null;
  }

  private triggerAutoStop(): void {
    if (this.isStopping || this.isCancelled || !this.mediaRecorder) return;
    this.isStopping = true;
    this.stopVadAndTimers();
    if (this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.cleanup();
      }
    }
  }

  private startVadLoop(): void {
    if (!this.analyser) return;

    const analyser = this.analyser;
    const bufferLength = analyser.fftSize;
    const dataArray = new Uint8Array(bufferLength);

    let noiseFloor = 0.015;
    let speechDetected = false;
    let silenceStartMs: number | null = null;
    const loopStartMs = Date.now();

    this.vadIntervalId = setInterval(() => {
      if (!this.isRecording() || !this.analyser) {
        return;
      }

      analyser.getByteTimeDomainData(dataArray);
      let sumSq = 0;
      for (let i = 0; i < dataArray.length; i++) {
        const normalized = (dataArray[i] - 128) / 128;
        sumSq += normalized * normalized;
      }
      const rawRms = Math.sqrt(sumSq / dataArray.length);
      const scaledRms = Math.min(1, rawRms * 4);
      this.options.onRmsLevel?.(scaledRms);

      const elapsed = Date.now() - loopStartMs;

      // Adapt noise floor during initial ambient calibration or before speech starts
      if (!speechDetected && (elapsed < 400 || rawRms < noiseFloor * 1.8)) {
        noiseFloor = Math.min(0.08, Math.max(0.008, noiseFloor * 0.85 + rawRms * 0.15));
      }

      const speechThreshold = Math.max(noiseFloor * 2.2, 0.028);
      const silenceThreshold = Math.max(noiseFloor * 1.4, 0.018);

      if (rawRms > speechThreshold) {
        speechDetected = true;
        silenceStartMs = null;
      } else if (speechDetected && rawRms < silenceThreshold) {
        if (silenceStartMs === null) {
          silenceStartMs = Date.now();
        } else if (Date.now() - silenceStartMs >= this.silenceDurationMs) {
          this.triggerAutoStop();
        }
      }
    }, 50);
  }

  private stopVadAndTimers(): void {
    if (this.vadIntervalId !== null) {
      clearInterval(this.vadIntervalId);
      this.vadIntervalId = null;
    }
    if (this.maxTimerId !== null) {
      clearTimeout(this.maxTimerId);
      this.maxTimerId = null;
    }
    this.options.onRmsLevel?.(0);
  }

  private stopStreamTracks(stream: MediaStream | null): void {
    if (!stream) return;
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore track stop errors
      }
    });
  }

  private cleanup(): void {
    this.stopVadAndTimers();
    this.stopStreamTracks(this.rawStream);
    this.rawStream = null;
    this.analyser = null;
    this.mediaRecorder = null;
    this.chunks = [];

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (ctx.state !== "closed" && typeof ctx.close === "function") {
        void ctx.close().catch(() => {});
      }
    }
  }
}
