"use client";

import * as React from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  RotateCw,
  ScanLine,
  Upload,
  X,
} from "lucide-react";
import {
  estimateSharpness,
  optimizeBillImage,
  rotateImage90,
  type OptimizedBillImageResult,
  type SharpnessResult,
} from "@/lib/billImageOptimizer";
import { cn } from "@/lib/utils";
import { isDemoMode } from "@/lib/demoFixtures";
import { isCapacitorNative } from "@/lib/authFetch";
import { captureBillPhotoNative } from "@/lib/nativeCamera";

export type ScannerStoreMode = "kirana" | "medical" | "electrical";

export interface FullBillScanPayload {
  capture_mode: "single";
  image_b64: string;
  previewUrl: string;
}

export interface BlockBillScanPayload {
  capture_mode: "block_by_block";
  blocks: {
    header_b64: string;
    table_b64: string;
    footer_b64: string;
  };
  previewUrl?: string;
}

export interface BlockScannerOverlayProps {
  mode?: ScannerStoreMode;
  isScanning?: boolean;
  onScanFullBill: (payload: FullBillScanPayload) => void | Promise<void>;
  onScanBlocks: (payload: BlockBillScanPayload) => void | Promise<void>;
  onLoadDemoBill: () => void;
  onClose?: () => void;
}

type CaptureStepKey = "header" | "table" | "footer";

interface BlockStepConfig {
  key: CaptureStepKey;
  stepNumber: number;
  label: string;
  hint: string;
}

const BLOCK_STEPS: BlockStepConfig[] = [
  {
    key: "header",
    stepNumber: 1,
    label: "1. Header",
    hint: "Distributor name, GSTIN, Invoice No & Date",
  },
  {
    key: "table",
    stepNumber: 2,
    label: "2. Items Table",
    hint: "All item rows, Qty, Rate, HSN & GST%",
  },
  {
    key: "footer",
    stepNumber: 3,
    label: "3. Totals",
    hint: "Subtotal, Tax summary & Grand Total",
  },
];

const MODE_ACCENT_BADGE: Record<ScannerStoreMode, string> = {
  kirana: "bg-primary text-on-primary",
  medical: "bg-medical text-on-primary",
  electrical: "bg-electrical text-on-primary",
};

const MODE_CTA_CLASS: Record<ScannerStoreMode, string> = {
  kirana: "bg-primary text-on-primary hover:bg-primary/90",
  medical: "bg-medical text-on-primary hover:bg-medical/90",
  electrical: "bg-electrical text-on-primary hover:bg-electrical/90",
};

export function BlockScannerOverlay({
  mode = "kirana",
  isScanning = false,
  onScanFullBill,
  onScanBlocks,
  onLoadDemoBill,
  onClose,
}: BlockScannerOverlayProps) {
  const [scanMode, setScanMode] = React.useState<"single" | "block_by_block">("single");
  const [cameraStatus, setCameraStatus] = React.useState<"initializing" | "ready" | "unavailable">(
    "initializing"
  );
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [isProcessingImage, setIsProcessingImage] = React.useState(false);
  const [processingError, setProcessingError] = React.useState<string | null>(null);

  // Live viewfinder sharpness & alignment grid toggle state
  const [useAlignmentGrid, setUseAlignmentGrid] = React.useState(true);
  const [sharpness, setSharpness] = React.useState<SharpnessResult>({
    score: 120,
    isBlurry: false,
  });

  // Single-bill preview state
  const [singlePreview, setSinglePreview] = React.useState<OptimizedBillImageResult | null>(null);

  // 3-Block stepper state
  const [activeBlockStep, setActiveBlockStep] = React.useState<number>(0);
  const [capturedBlocks, setCapturedBlocks] = React.useState<
    Partial<Record<CaptureStepKey, OptimizedBillImageResult>>
  >({});

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const sharpnessCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const stopCamera = React.useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = React.useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("unavailable");
      setCameraError("Camera access is not supported on this browser. Upload a bill photo or load the demo bill.");
      return;
    }

    stopCamera();
    setCameraStatus("initializing");
    setCameraError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment",
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraStatus("ready");
    } catch (err) {
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission denied. Upload a bill photo from gallery or load the demo bill."
          : "Rear camera unavailable. Upload a bill photo from gallery or load the demo bill.";
      setCameraStatus("unavailable");
      setCameraError(message);
    }
  }, [stopCamera]);

  // Start camera when live viewfinder is needed, and stop tracks on unmount
  const needsLiveViewfinder =
    scanMode === "single"
      ? singlePreview === null
      : !(capturedBlocks.header && capturedBlocks.table && capturedBlocks.footer);

  React.useEffect(() => {
    if (needsLiveViewfinder) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [needsLiveViewfinder, startCamera, stopCamera]);

  // Periodic Laplacian variance blur check on live video feed
  React.useEffect(() => {
    if (cameraStatus !== "ready" || !needsLiveViewfinder) {
      return;
    }

    const intervalId = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      if (!sharpnessCanvasRef.current) {
        sharpnessCanvasRef.current = document.createElement("canvas");
      }
      const scratch = sharpnessCanvasRef.current;
      const sampleW = 320;
      const sampleH = Math.max(180, Math.round((video.videoHeight / video.videoWidth) * sampleW));
      if (scratch.width !== sampleW || scratch.height !== sampleH) {
        scratch.width = sampleW;
        scratch.height = sampleH;
      }

      const ctx = scratch.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, sampleW, sampleH);
      const result = estimateSharpness(scratch);
      setSharpness(result);
    }, 350);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [cameraStatus, needsLiveViewfinder]);

  const handleClose = () => {
    stopCamera();
    onClose?.();
  };

  const handleSwitchMode = (nextMode: "single" | "block_by_block") => {
    setProcessingError(null);
    setScanMode(nextMode);
  };

  const processImageSource = async (
    source: File | Blob | HTMLVideoElement | HTMLCanvasElement | string
  ) => {
    setIsProcessingImage(true);
    setProcessingError(null);

    try {
      const optimized = await optimizeBillImage(source, {
        maxEdge: 2048,
        quality: 0.86,
        enableAlignmentGrid: true,
      });

      if (scanMode === "single") {
        setSinglePreview(optimized);
      } else {
        const currentStep = BLOCK_STEPS[activeBlockStep] ?? BLOCK_STEPS[0];
        setCapturedBlocks((prev) => {
          const next = { ...prev, [currentStep.key]: optimized };
          // Advance to next missing block automatically
          const nextMissingIdx = BLOCK_STEPS.findIndex((s) => !next[s.key]);
          if (nextMissingIdx !== -1) {
            setActiveBlockStep(nextMissingIdx);
          }
          return next;
        });
      }
    } catch (err) {
      setProcessingError(
        err instanceof Error ? err.message : "Could not process bill image. Please try again."
      );
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleCaptureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setProcessingError("Camera frame is not ready yet. Please hold steady for a moment.");
      return;
    }
    await processImageSource(video);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so selecting the same file again still triggers onChange
    e.target.value = "";
    if (!file) return;
    await processImageSource(file);
  };

  const handleOpenGalleryOrNativeCamera = async () => {
    if (isCapacitorNative()) {
      try {
        const dataUrl = await captureBillPhotoNative();
        if (dataUrl) {
          await processImageSource(dataUrl);
        }
        return;
      } catch {
        // User cancelled or camera permission denied — fallback to file picker
      }
    }
    fileInputRef.current?.click();
  };

  const handleRotateSinglePreview = async () => {
    if (!singlePreview || isProcessingImage || isScanning) return;
    setIsProcessingImage(true);
    setProcessingError(null);
    try {
      const rotated = await rotateImage90(singlePreview.dataUrl, {
        enableAlignmentGrid: true,
      });
      setSinglePreview((prev) =>
        prev
          ? {
              ...prev,
              image_b64: rotated.image_b64,
              dataUrl: rotated.dataUrl,
              grid_image_b64: rotated.grid_image_b64,
              grid_dataUrl: rotated.grid_dataUrl,
              alignmentGrid: rotated.alignmentGrid,
              width: rotated.width,
              height: rotated.height,
            }
          : null
      );
    } catch (err) {
      setProcessingError(
        err instanceof Error ? err.message : "Failed to rotate image."
      );
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleSubmitSingleScan = async () => {
    if (!singlePreview || isScanning || isProcessingImage) return;
    await onScanFullBill({
      capture_mode: "single",
      image_b64: useAlignmentGrid ? singlePreview.grid_image_b64 : singlePreview.image_b64,
      previewUrl: singlePreview.dataUrl,
    });
  };

  const allBlocksCaptured = Boolean(
    capturedBlocks.header && capturedBlocks.table && capturedBlocks.footer
  );

  const handleSubmitBlocks = async () => {
    if (!capturedBlocks.header || !capturedBlocks.table || !capturedBlocks.footer) return;
    if (isScanning || isProcessingImage) return;

    await onScanBlocks({
      capture_mode: "block_by_block",
      blocks: {
        header_b64: capturedBlocks.header.image_b64,
        table_b64: useAlignmentGrid
          ? capturedBlocks.table.grid_image_b64
          : capturedBlocks.table.image_b64,
        footer_b64: capturedBlocks.footer.image_b64,
      },
      previewUrl: capturedBlocks.table.dataUrl || capturedBlocks.header.dataUrl,
    });
  };

  const currentStepConfig = BLOCK_STEPS[activeBlockStep] ?? BLOCK_STEPS[0];
  const busy = isScanning || isProcessingImage;

  return (
    <div className="w-full max-w-2xl mx-auto rounded-md border border-outline-variant bg-surface text-on-surface shadow-md overflow-hidden">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-outline-variant bg-surface-container-low">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={cn(
              "inline-flex items-center justify-center rounded-md px-2.5 py-1 text-xs font-semibold uppercase tracking-wide shrink-0",
              MODE_ACCENT_BADGE[mode]
            )}
          >
            {mode}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-on-surface truncate">
              {scanMode === "single" ? "1-Tap Full-Bill Scan" : "3-Block Bill Scan"}
            </h2>
            <p className="text-xs text-on-surface-variant truncate">
              {scanMode === "single"
                ? "Recommended • Client-side 1600px sharp JPEG"
                : "Step-by-step capture for long or blurry bills"}
            </p>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close scanner"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-md border border-outline-variant bg-surface text-on-surface hover:bg-surface-container active:scale-95 transition-transform"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Mode Toggle Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-surface-container border-b border-outline-variant">
        <button
          type="button"
          onClick={() => handleSwitchMode("single")}
          disabled={busy}
          className={cn(
            "flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors active:scale-95",
            scanMode === "single"
              ? "bg-surface text-primary border border-primary shadow-sm"
              : "bg-transparent text-on-surface-variant hover:bg-surface-container-high"
          )}
        >
          <ScanLine className="h-4 w-4 shrink-0" />
          <span>1-Tap Full Bill (Recommended)</span>
        </button>

        <button
          type="button"
          onClick={() => handleSwitchMode("block_by_block")}
          disabled={busy}
          className={cn(
            "flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors active:scale-95",
            scanMode === "block_by_block"
              ? "bg-surface text-primary border border-primary shadow-sm"
              : "bg-transparent text-on-surface-variant hover:bg-surface-container-high"
          )}
        >
          <Layers className="h-4 w-4 shrink-0" />
          <span>Long / Blurry Bill? (3-Block Mode)</span>
        </button>
      </div>

      {/* 3-Block Stepper Header */}
      {scanMode === "block_by_block" && (
        <div className="px-4 py-3 bg-surface-container-low border-b border-outline-variant space-y-2">
          <div className="grid grid-cols-3 gap-2">
            {BLOCK_STEPS.map((step, idx) => {
              const isCaptured = Boolean(capturedBlocks[step.key]);
              const isActive = activeBlockStep === idx;
              return (
                <button
                  key={step.key}
                  type="button"
                  disabled={busy}
                  onClick={() => setActiveBlockStep(idx)}
                  className={cn(
                    "min-h-[44px] flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold border transition-colors active:scale-95",
                    isActive
                      ? "border-primary bg-surface text-primary shadow-sm"
                      : isCaptured
                        ? "border-secondary bg-secondary-container text-on-secondary-container"
                        : "border-outline-variant bg-surface text-on-surface-variant"
                  )}
                >
                  {isCaptured ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <span className="h-4 w-4 rounded-full border border-current inline-flex items-center justify-center text-[10px] shrink-0">
                      {step.stepNumber}
                    </span>
                  )}
                  <span className="truncate">{step.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-on-surface-variant text-center">
            Capturing <span className="font-semibold text-on-surface">{currentStepConfig.label}</span>:{" "}
            {currentStepConfig.hint}
          </p>
        </div>
      )}

      {/* Main Content Area */}
      <div className="p-4 space-y-4">
        {processingError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md bg-error-container text-error px-3 py-2.5 text-xs font-medium"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{processingError}</span>
          </div>
        )}

        {/* Hidden Gallery / File Input (always available) */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload bill image from gallery"
        />

        {/* SINGLE MODE: PREVIEW SCREEN */}
        {scanMode === "single" && singlePreview ? (
          <div className="space-y-3">
            <div className="relative rounded-md overflow-hidden border border-outline-variant bg-inverse-surface">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={useAlignmentGrid ? singlePreview.grid_dataUrl : singlePreview.dataUrl}
                alt="Captured bill preview"
                className="w-full max-h-[380px] object-contain mx-auto"
              />
              <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/95 text-on-surface px-3 py-1 text-xs font-mono font-semibold shadow-sm">
                  {singlePreview.width}x{singlePreview.height} •{" "}
                  {Math.max(1, Math.round(singlePreview.byteSize / 1024))} KB
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold shadow-sm",
                    singlePreview.sharpness.isBlurry
                      ? "bg-error-container text-error"
                      : "bg-secondary-container text-on-secondary-container"
                  )}
                >
                  {singlePreview.sharpness.isBlurry ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>Halka blur detected</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Sharp &amp; Ready</span>
                    </>
                  )}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-outline-variant bg-surface-container-low text-xs">
              <span className="text-on-surface-variant">
                Grid Guide{" "}
                {singlePreview.alignmentGrid.applied
                  ? singlePreview.alignmentGrid.fallbackRulerOnly
                    ? "(Edge ruler)"
                    : `(${singlePreview.alignmentGrid.rowGuideCount} rows • ${singlePreview.alignmentGrid.colGuideCount} cols)`
                  : "(Off)"}
              </span>
              <button
                type="button"
                aria-pressed={useAlignmentGrid}
                onClick={() => setUseAlignmentGrid((prev) => !prev)}
                className={cn(
                  "px-2.5 py-1 rounded-full font-semibold transition-colors",
                  useAlignmentGrid
                    ? "bg-primary text-on-primary"
                    : "bg-surface-container-high text-on-surface-variant"
                )}
              >
                {useAlignmentGrid ? "ON" : "OFF"}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleRotateSinglePreview}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container active:scale-95 transition-transform disabled:opacity-50"
              >
                <RotateCw className="h-4 w-4" />
                <span>Rotate 90°</span>
              </button>

              <button
                type="button"
                onClick={() => setSinglePreview(null)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container active:scale-95 transition-transform disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Retake</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleSubmitSingleScan}
              disabled={busy}
              className={cn(
                "w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-md px-4 py-3 text-sm font-bold shadow-md active:scale-95 transition-transform disabled:opacity-60",
                MODE_CTA_CLASS[mode]
              )}
            >
              {isScanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Scanning Bill...</span>
                </>
              ) : (
                <>
                  <ScanLine className="h-4 w-4" />
                  <span>Scan Bill</span>
                </>
              )}
            </button>
          </div>
        ) : scanMode === "block_by_block" && allBlocksCaptured ? (
          /* 3-BLOCK MODE: REVIEW & SUBMIT ALL 3 BLOCKS */
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              {BLOCK_STEPS.map((step, idx) => {
                const item = capturedBlocks[step.key];
                if (!item) return null;
                return (
                  <div
                    key={step.key}
                    className="rounded-md border border-outline-variant bg-surface-container-low overflow-hidden flex flex-col"
                  >
                    <div className="relative h-28 bg-inverse-surface">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.dataUrl}
                        alt={step.label}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2 flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-on-surface truncate">
                        {step.label}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setCapturedBlocks((prev) => {
                            const copy = { ...prev };
                            delete copy[step.key];
                            return copy;
                          });
                          setActiveBlockStep(idx);
                        }}
                        className="min-h-[44px] w-full rounded-md border border-outline-variant bg-surface text-xs font-semibold text-on-surface hover:bg-surface-container active:scale-95"
                      >
                        Retake
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleSubmitBlocks}
              disabled={busy}
              className={cn(
                "w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-md px-4 py-3 text-sm font-bold shadow-md active:scale-95 transition-transform disabled:opacity-60",
                MODE_CTA_CLASS[mode]
              )}
            >
              {isScanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Scanning 3 Blocks...</span>
                </>
              ) : (
                <>
                  <Layers className="h-4 w-4" />
                  <span>Scan 3 Blocks Together</span>
                </>
              )}
            </button>
          </div>
        ) : (
          /* LIVE VIEWFINDER OR CAMERA FALLBACK */
          <div className="space-y-3">
            {cameraStatus !== "unavailable" ? (
              <div className="relative rounded-md overflow-hidden bg-inverse-surface border border-outline-variant aspect-[4/3] sm:aspect-video">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />

                {/* Landscape-friendly Alignment Frame */}
                <div className="absolute inset-4 sm:inset-6 border-2 border-dashed border-surface/80 rounded-md pointer-events-none flex flex-col justify-between p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-inverse-surface/80 text-surface px-2.5 py-1 text-[11px] font-medium">
                      {scanMode === "single"
                        ? "Fit full bill inside frame"
                        : `Align ${currentStepConfig.label}`}
                    </span>

                    {/* Live Sharpness Pill */}
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-sm",
                        sharpness.isBlurry
                          ? "bg-error-container text-error"
                          : "bg-secondary-container text-on-secondary-container"
                      )}
                    >
                      {sharpness.isBlurry ? (
                        <>
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Halka blur hai, phone steady rakhein</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Sharp - Tap to Scan</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="text-center">
                    <span className="inline-block rounded-md bg-inverse-surface/75 text-surface px-2.5 py-1 text-[11px]">
                      13-column GST bills: landscape hold works best
                    </span>
                  </div>
                </div>

                {cameraStatus === "initializing" && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-inverse-surface/85 text-surface">
                    <Loader2 className="h-6 w-6 animate-spin" />
                    <span className="text-xs font-medium">Starting rear camera...</span>
                  </div>
                )}
              </div>
            ) : (
              /* Camera Unavailable / Permission Denied Fallback Card */
              <div className="rounded-md border border-outline-variant bg-surface-container-low p-5 text-center space-y-3">
                <div className="mx-auto h-12 w-12 rounded-full bg-error-container text-error flex items-center justify-center">
                  <Camera className="h-6 w-6" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-on-surface">Camera Unavailable</p>
                  <p className="text-xs text-on-surface-variant max-w-md mx-auto">
                    {cameraError ||
                      "Upload a bill photo from your gallery or load the demo Kirana bill."}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleOpenGalleryOrNativeCamera()}
                    disabled={busy}
                    className={cn(
                      "min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold active:scale-95 transition-transform",
                      MODE_CTA_CLASS[mode]
                    )}
                  >
                    <Upload className="h-4 w-4" />
                    <span>Upload from Gallery</span>
                  </button>

                  {isDemoMode() && (
                    <button
                      type="button"
                      onClick={onLoadDemoBill}
                      disabled={busy}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface px-4 py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container active:scale-95 transition-transform"
                    >
                      <FileText className="h-4 w-4 text-secondary" />
                      <span>Load Demo Kirana Bill INV-8821</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Primary Capture + Fallback Action Row */}
            {cameraStatus !== "unavailable" && (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleCaptureFromCamera}
                  disabled={cameraStatus !== "ready" || busy}
                  className={cn(
                    "w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-md px-4 py-3 text-sm font-bold shadow-md active:scale-95 transition-transform disabled:opacity-50",
                    MODE_CTA_CLASS[mode]
                  )}
                >
                  {isProcessingImage ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Optimizing 1600px JPEG...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="h-5 w-5" />
                      <span>
                        {scanMode === "single"
                          ? "Capture Full Bill"
                          : `Capture ${currentStepConfig.label}`}
                      </span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenGalleryOrNativeCamera()}
                    disabled={busy}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container active:scale-95 transition-transform"
                  >
                    <Upload className="h-4 w-4" />
                    <span>Gallery / File Upload</span>
                  </button>

                  {isDemoMode() && (
                    <button
                      type="button"
                      onClick={onLoadDemoBill}
                      disabled={busy}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container active:scale-95 transition-transform"
                    >
                      <FileText className="h-4 w-4 text-secondary" />
                      <span>Load Demo Kirana Bill INV-8821</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
