// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import ReactDOMServer from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ricky0123/vad-react", () => ({
  useMicVAD: () => ({
    listening: false,
    errored: false,
    loading: false,
    userSpeaking: false,
    pause: vi.fn(),
    start: vi.fn(),
    toggle: vi.fn(),
  }),
}));

import {
  useVoiceOrb,
  isChromeDesktopBrowser,
  pickSupportedAudioMime,
  MAX_RECORDING_MS,
  type VoiceParseResponse,
} from "@/hooks/useVoiceOrb";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { apiClient } from "@/lib/apiClient";
import { usePosStore } from "@/store/posStore";

function setNavigatorProps(props: {
  userAgent?: string;
  maxTouchPoints?: number;
  brave?: unknown;
  onLine?: boolean;
  getUserMedia?: unknown;
}) {
  if (props.userAgent !== undefined) {
    Object.defineProperty(navigator, "userAgent", {
      value: props.userAgent,
      configurable: true,
    });
  }
  if (props.maxTouchPoints !== undefined) {
    Object.defineProperty(navigator, "maxTouchPoints", {
      value: props.maxTouchPoints,
      configurable: true,
    });
  }
  if ("brave" in props) {
    Object.defineProperty(navigator as any, "brave", {
      value: props.brave,
      configurable: true,
    });
  }
  if (props.onLine !== undefined) {
    Object.defineProperty(navigator, "onLine", {
      value: props.onLine,
      configurable: true,
    });
  }
  if (props.getUserMedia !== undefined) {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: props.getUserMedia },
      configurable: true,
    });
  }
}

interface MockTrack {
  stop: ReturnType<typeof vi.fn>;
}

interface MockMediaRecorderInstance {
  state: "inactive" | "recording" | "paused";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onerror: ((e: any) => void) | null;
  onstop: (() => void | Promise<void>) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  emitChunk: (size: number, type?: string) => void;
  triggerError: (message?: string) => void;
}

function createMockMediaRecorderClass(options?: {
  supportedMimes?: string[];
  autoEmitSize?: number;
}) {
  const instances: MockMediaRecorderInstance[] = [];
  const supported = new Set(options?.supportedMimes ?? ["audio/webm;codecs=opus", "audio/webm"]);

  class MockMediaRecorder {
    static isTypeSupported = vi.fn((mime: string) => supported.has(mime));
    state: "inactive" | "recording" | "paused" = "inactive";
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: ((e: any) => void) | null = null;
    onstop: (() => void | Promise<void>) | null = null;

    constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType || "audio/webm";
      instances.push(this as unknown as MockMediaRecorderInstance);
    }

    start = vi.fn(() => {
      this.state = "recording";
    });

    stop = vi.fn(() => {
      this.state = "inactive";
      if (options?.autoEmitSize !== undefined && this.ondataavailable) {
        const bytes = new Uint8Array(options.autoEmitSize).fill(65);
        this.ondataavailable({ data: new Blob([bytes], { type: this.mimeType }) });
      }
      if (this.onstop) {
        void this.onstop();
      }
    });

    emitChunk(size: number, type?: string) {
      const bytes = new Uint8Array(size).fill(65);
      this.ondataavailable?.({ data: new Blob([bytes], { type: type || this.mimeType }) });
    }

    triggerError(message = "Hardware mic failure") {
      this.state = "inactive";
      this.onerror?.({ error: new Error(message), message });
    }
  }

  return { MockMediaRecorder, instances };
}

describe("Voice Audio Fallback & Browser Routing (useVoiceOrb + VoiceOrbDock)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let latestHook: ReturnType<typeof useVoiceOrb> | null = null;

  const originalUserAgent = navigator.userAgent;
  const originalMaxTouchPoints = navigator.maxTouchPoints;
  const originalOnLine = navigator.onLine;
  const originalMediaRecorder = (globalThis as any).MediaRecorder;
  const originalSpeechRecognition = (window as any).SpeechRecognition;
  const originalWebkitSpeechRecognition = (window as any).webkitSpeechRecognition;
  const originalSpeechSynthesis = window.speechSynthesis;
  const originalUtterance = (globalThis as any).SpeechSynthesisUtterance;

  function HookHarness({
    onParsed,
    onError,
  }: {
    onParsed?: (res: VoiceParseResponse) => void;
    onError?: (err: Error) => void;
  }) {
    const hook = useVoiceOrb({ mode: "kirana", onParsed, onError });
    latestHook = hook;
    return null;
  }

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    latestHook = null;

    usePosStore.setState({
      activeMode: "kirana",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
      cartsByMode: { kirana: [], medical: [], electrical: [] },
    });

    setNavigatorProps({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
      brave: undefined,
      onLine: true,
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();

    setNavigatorProps({
      userAgent: originalUserAgent,
      maxTouchPoints: originalMaxTouchPoints,
      brave: undefined,
      onLine: originalOnLine,
    });
    (globalThis as any).MediaRecorder = originalMediaRecorder;
    (window as any).SpeechRecognition = originalSpeechRecognition;
    (window as any).webkitSpeechRecognition = originalWebkitSpeechRecognition;
    Object.defineProperty(window, "speechSynthesis", {
      value: originalSpeechSynthesis,
      configurable: true,
    });
    (globalThis as any).SpeechSynthesisUtterance = originalUtterance;
  });

  describe("1. Browser Routing & MIME Selection", () => {
    it("routes desktop Chrome and Edge to SpeechRecognition, and excludes iOS, iPadOS, Firefox, Brave, Opera, Vivaldi, SamsungBrowser", () => {
      (window as any).webkitSpeechRecognition = vi.fn();

      // Desktop Chrome -> SpeechRecognition
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        maxTouchPoints: 0,
        brave: undefined,
      });
      expect(isChromeDesktopBrowser()).toBe(true);

      // Desktop Edge -> SpeechRecognition
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
      });
      expect(isChromeDesktopBrowser()).toBe(true);

      // Brave desktop -> excluded (MediaRecorder)
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        brave: { isBrave: async () => true },
      });
      expect(isChromeDesktopBrowser()).toBe(false);
      setNavigatorProps({ brave: undefined });

      // Opera -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/114.0.0.0",
      });
      expect(isChromeDesktopBrowser()).toBe(false);

      // Vivaldi -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Vivaldi/6.9.0",
      });
      expect(isChromeDesktopBrowser()).toBe(false);

      // SamsungBrowser -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
      });
      expect(isChromeDesktopBrowser()).toBe(false);

      // Firefox -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });
      expect(isChromeDesktopBrowser()).toBe(false);

      // iPhone Safari -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      });
      expect(isChromeDesktopBrowser()).toBe(false);

      // iPadOS Desktop UA (Macintosh + maxTouchPoints > 1) -> excluded
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
        maxTouchPoints: 5,
      });
      expect(isChromeDesktopBrowser()).toBe(false);
    });

    it("picks first supported MIME type in preference order", () => {
      const { MockMediaRecorder } = createMockMediaRecorderClass({
        supportedMimes: ["audio/mp4", "audio/ogg"],
      });
      (globalThis as any).MediaRecorder = MockMediaRecorder;
      expect(pickSupportedAudioMime()).toBe("audio/mp4");

      const { MockMediaRecorder: OpusRecorder } = createMockMediaRecorderClass({
        supportedMimes: ["audio/webm;codecs=opus", "audio/webm"],
      });
      (globalThis as any).MediaRecorder = OpusRecorder;
      expect(pickSupportedAudioMime()).toBe("audio/webm;codecs=opus");
    });

    it("uses SpeechRecognition on desktop Chrome and falls back to MediaRecorder on network error", async () => {
      const srInstances: any[] = [];
      class MockSpeechRecognition {
        lang = "";
        interimResults = false;
        continuous = false;
        maxAlternatives = 1;
        onstart: (() => void) | null = null;
        onresult: ((e: any) => void) | null = null;
        onerror: ((e: any) => void) | null = null;
        onend: (() => void) | null = null;
        start = vi.fn(() => {
          this.onstart?.();
        });
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          srInstances.push(this);
        }
      }
      (window as any).SpeechRecognition = MockSpeechRecognition;
      (window as any).webkitSpeechRecognition = undefined;

      const trackStop = vi.fn();
      const getUserMedia = vi.fn(async () => ({
        getTracks: () => [{ stop: trackStop }],
      }));
      setNavigatorProps({ getUserMedia });
      const { MockMediaRecorder } = createMockMediaRecorderClass();
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      await act(async () => {
        root.render(React.createElement(HookHarness));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(srInstances).toHaveLength(1);
      expect(srInstances[0].start).toHaveBeenCalledTimes(1);
      expect(getUserMedia).not.toHaveBeenCalled();

      // Simulate SpeechRecognition "network" error -> triggers MediaRecorder fallback
      await act(async () => {
        srInstances[0].onerror?.({ error: "network" });
      });

      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(latestHook!.isListening).toBe(true);
    });
  });

  describe("2. Double-Tap Lock, Unmount Safety, & Error Cleanup", () => {
    it("prevents concurrent getUserMedia calls on double-tap while permission prompt is pending", async () => {
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      });
      (window as any).SpeechRecognition = undefined;
      (window as any).webkitSpeechRecognition = undefined;

      let resolveStream!: (stream: any) => void;
      const getUserMedia = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveStream = resolve;
          })
      );
      setNavigatorProps({ getUserMedia });

      const { MockMediaRecorder, instances } = createMockMediaRecorderClass();
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      await act(async () => {
        root.render(React.createElement(HookHarness));
      });

      // Rapid double-tap while getUserMedia is still unresolved
      await act(async () => {
        latestHook!.toggleListening();
        latestHook!.toggleListening();
      });

      expect(getUserMedia).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveStream({ getTracks: () => [{ stop: vi.fn() }] });
      });

      expect(instances).toHaveLength(1);
      expect(latestHook!.isListening).toBe(true);
    });

    it("stops stream tracks immediately if unmounted while getUserMedia permission prompt is pending", async () => {
      setNavigatorProps({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });

      let resolveStream!: (stream: any) => void;
      const trackStop = vi.fn();
      const getUserMedia = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveStream = resolve;
          })
      );
      setNavigatorProps({ getUserMedia });

      const { MockMediaRecorder, instances } = createMockMediaRecorderClass();
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      await act(async () => {
        root.render(React.createElement(HookHarness));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });

      // Unmount before user approves mic prompt
      await act(async () => {
        root.unmount();
      });

      await act(async () => {
        resolveStream({ getTracks: () => [{ stop: trackStop }] });
      });

      expect(trackStop).toHaveBeenCalledTimes(1);
      expect(instances).toHaveLength(0);
    });

    it("releases mic tracks and resets state when MediaRecorder.onerror fires", async () => {
      setNavigatorProps({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });

      const trackStop = vi.fn();
      setNavigatorProps({
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })),
      });
      const { MockMediaRecorder, instances } = createMockMediaRecorderClass();
      (globalThis as any).MediaRecorder = MockMediaRecorder;
      const onError = vi.fn();

      await act(async () => {
        root.render(React.createElement(HookHarness, { onError }));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });
      expect(latestHook!.isListening).toBe(true);

      await act(async () => {
        instances[0].triggerError("Device disconnected");
      });

      expect(trackStop).toHaveBeenCalledTimes(1);
      expect(latestHook!.isListening).toBe(false);
      expect(latestHook!.error).toContain("Device disconnected");
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it("auto-stops recording after MAX_RECORDING_MS (10s) so mobile users never stay stuck recording", async () => {
      vi.useFakeTimers();
      try {
        setNavigatorProps({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
        });

        const trackStop = vi.fn();
        setNavigatorProps({
          getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })),
        });
        const { MockMediaRecorder, instances } = createMockMediaRecorderClass({
          autoEmitSize: 512,
        });
        (globalThis as any).MediaRecorder = MockMediaRecorder;

        const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
          status: 200,
          degradedMode: false,
          data: {
            normalized_transcript: "paav chini",
            latency_ms: 80,
            engine_mode: "cloud",
            deltas: [],
          },
        });

        await act(async () => {
          root.render(React.createElement(HookHarness));
        });

        await act(async () => {
          latestHook!.toggleListening();
        });
        expect(latestHook!.isListening).toBe(true);
        expect(instances[0].state).toBe("recording");

        // Advance past MAX_RECORDING_MS (10s)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS);
        });

        expect(instances[0].stop).toHaveBeenCalledTimes(1);
        expect(trackStop).toHaveBeenCalledTimes(1);
        expect(latestHook!.isListening).toBe(false);
        expect(postSpy).toHaveBeenCalledTimes(1);
        expect(latestHook!.transcript).toBe("paav chini");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("3. Offline Mode Guard & iOS SpeechSynthesis Unlock", () => {
    it("blocks MediaRecorder when offlineMode is true and surfaces clear guidance without requesting mic", async () => {
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      });
      usePosStore.setState({ offlineMode: true });

      const getUserMedia = vi.fn();
      setNavigatorProps({ getUserMedia });
      const onError = vi.fn();

      await act(async () => {
        root.render(React.createElement(HookHarness, { onError }));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(getUserMedia).not.toHaveBeenCalled();
      expect(latestHook!.isListening).toBe(false);
      expect(latestHook!.error).toMatch(/Offline mode active/i);
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it("unlocks iOS speechSynthesis in toggleListening without cancelling the silent unlock utterance before getUserMedia", async () => {
      setNavigatorProps({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      });

      const speakMock = vi.fn();
      const cancelMock = vi.fn();
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          speaking: false,
          speak: speakMock,
          cancel: cancelMock,
        },
        configurable: true,
      });
      (globalThis as any).SpeechSynthesisUtterance = class {
        text: string;
        volume = 1;
        constructor(t = "") {
          this.text = t;
        }
      };

      setNavigatorProps({
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      });
      const { MockMediaRecorder } = createMockMediaRecorderClass();
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      await act(async () => {
        root.render(React.createElement(HookHarness));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(speakMock).toHaveBeenCalledTimes(1);
      expect(speakMock.mock.calls[0][0].volume).toBe(0);
      expect(cancelMock).not.toHaveBeenCalled();
    });
  });

  describe("4. Audio Upload, 400-byte Guard, & isProcessing State", () => {
    it("uploads audio >= 400 bytes, tracks isProcessing state, blocks double-tap while processing, and updates transcript", async () => {
      setNavigatorProps({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });

      const trackStop = vi.fn();
      setNavigatorProps({
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })),
      });
      const { MockMediaRecorder, instances } = createMockMediaRecorderClass({
        supportedMimes: ["audio/webm;codecs=opus"],
        autoEmitSize: 450, // Short 1-word command (> 400 bytes)
      });
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      let resolvePost!: (res: any) => void;
      const postSpy = vi.spyOn(apiClient, "post").mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvePost = resolve;
          })
      );
      const onParsed = vi.fn();

      await act(async () => {
        root.render(React.createElement(HookHarness, { onParsed }));
      });

      // Start recording
      await act(async () => {
        latestHook!.toggleListening();
      });
      expect(latestHook!.isListening).toBe(true);
      expect(latestHook!.isProcessing).toBe(false);

      // Stop recording -> triggers encoding & upload
      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(latestHook!.isListening).toBe(false);
      expect(latestHook!.isProcessing).toBe(true);
      expect(trackStop).toHaveBeenCalledTimes(1);

      // Tapping again while isProcessing is true should be blocked
      await act(async () => {
        latestHook!.toggleListening();
      });
      expect(instances).toHaveLength(1);

      expect(postSpy).toHaveBeenCalledWith(
        "/api/v1/voice/parse",
        expect.objectContaining({
          audio_b64: expect.any(String),
          audio_mime: "audio/webm;codecs=opus",
          transcript: "",
          mode: "kirana",
          language: "en-IN",
          cart_snapshot: [],
        })
      );

      await act(async () => {
        resolvePost({
          status: 200,
          degradedMode: false,
          data: {
            normalized_transcript: "chini",
            latency_ms: 110,
            engine_mode: "cloud",
            deltas: [],
          },
        });
      });

      expect(latestHook!.isProcessing).toBe(false);
      expect(latestHook!.transcript).toBe("chini");
      expect(onParsed).toHaveBeenCalledTimes(1);
    });

    it("rejects blobs smaller than 400 bytes without uploading", async () => {
      setNavigatorProps({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });
      setNavigatorProps({
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      });
      const { MockMediaRecorder } = createMockMediaRecorderClass({
        autoEmitSize: 200,
      });
      (globalThis as any).MediaRecorder = MockMediaRecorder;
      const postSpy = vi.spyOn(apiClient, "post");
      const onError = vi.fn();

      await act(async () => {
        root.render(React.createElement(HookHarness, { onError }));
      });

      await act(async () => {
        latestHook!.toggleListening();
      });
      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(postSpy).not.toHaveBeenCalled();
      expect(latestHook!.isProcessing).toBe(false);
      expect(latestHook!.error).toMatch(/too short/i);
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it("shows offline_fallback toast when normalized_transcript is non-empty, and surfaces error when empty", async () => {
      setNavigatorProps({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      });
      setNavigatorProps({
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      });
      const { MockMediaRecorder } = createMockMediaRecorderClass({
        autoEmitSize: 600,
      });
      (globalThis as any).MediaRecorder = MockMediaRecorder;

      const postSpy = vi
        .spyOn(apiClient, "post")
        .mockResolvedValueOnce({
          status: 200,
          degradedMode: false,
          data: {
            normalized_transcript: "paav chini",
            latency_ms: 45,
            engine_mode: "offline_fallback",
            deltas: [],
          },
        })
        .mockResolvedValueOnce({
          status: 200,
          degradedMode: false,
          data: {
            normalized_transcript: "",
            latency_ms: 25,
            engine_mode: "offline_fallback",
            deltas: [],
            tts_reply_hi: "Audio transcribe nahi ho saka.",
          },
        });

      const onError = vi.fn();

      await act(async () => {
        root.render(React.createElement(HookHarness, { onError }));
      });

      // 1st upload: offline_fallback with non-empty transcript -> offline toast
      await act(async () => {
        latestHook!.toggleListening();
      });
      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(
        usePosStore.getState().toasts.some((t) => t.type === "offline")
      ).toBe(true);

      // 2nd upload: empty transcript -> error surfaced, onError called
      usePosStore.setState({ toasts: [] });
      await act(async () => {
        latestHook!.toggleListening();
      });
      await act(async () => {
        latestHook!.toggleListening();
      });

      expect(
        usePosStore.getState().toasts.some((t) => t.type === "offline")
      ).toBe(false);
      expect(latestHook!.error).toBe("Audio transcribe nahi ho saka.");
      expect(onError).toHaveBeenCalledTimes(1);
    });
  });

  describe("5. VoiceOrbDock isProcessing UI", () => {
    it("shows 'Analyzing voice...' and disables the orb button while isProcessing is true", () => {
      const html = ReactDOMServer.renderToString(
        <VoiceOrbDock isProcessing={true} />
      );

      expect(html).toContain("Analyzing voice...");
      expect(html).toContain("disabled");
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('aria-label="Start voice listening"');
      expect(html).toContain('aria-live="polite"');
    });
  });
});
