export interface SharpnessResult {
  score: number;
  isBlurry: boolean;
}

export interface OptimizeBillImageOptions {
  maxEdge?: number;
  quality?: number;
  contrast?: number;
  enableAlignmentGrid?: boolean;
}

export interface AlignmentGridStats {
  applied: boolean;
  axis: "horizontal" | "vertical";
  rowGuideCount: number;
  colGuideCount: number;
  fallbackRulerOnly: boolean;
}

export interface OptimizedBillImageResult {
  image_b64: string;
  dataUrl: string;
  grid_image_b64: string;
  grid_dataUrl: string;
  alignmentGrid: AlignmentGridStats;
  width: number;
  height: number;
  byteSize: number;
  sharpness: SharpnessResult;
}

export interface RotatedBillImageResult {
  image_b64: string;
  dataUrl: string;
  grid_image_b64: string;
  grid_dataUrl: string;
  alignmentGrid: AlignmentGridStats;
  width: number;
  height: number;
}

const DEFAULT_MAX_EDGE = 2048;
const DEFAULT_QUALITY = 0.86;
const DEFAULT_CONTRAST = 1.18;
const SHARPNESS_THRESHOLD = 95;

function stripDataUrlPrefix(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(",");
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function estimateBase64ByteSize(b64: string): number {
  if (!b64) return 0;
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function clampByte(value: number): number {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value | 0;
}

function loadImageFromUrl(url: string, isObjectUrl: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!isObjectUrl && !url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image source for bill optimization."));
    img.src = url;
  });
}

async function resolveDrawableSource(
  source: File | Blob | HTMLVideoElement | HTMLCanvasElement | string
): Promise<{
  drawable: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof source === "string") {
    const img = await loadImageFromUrl(source, false);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      throw new Error("Image source has zero dimensions.");
    }
    return { drawable: img, width, height, cleanup: () => {} };
  }

  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) {
    const width = source.videoWidth;
    const height = source.videoHeight;
    if (width <= 0 || height <= 0) {
      throw new Error("Video stream is not ready yet.");
    }
    return { drawable: source, width, height, cleanup: () => {} };
  }

  if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) {
    const width = source.width;
    const height = source.height;
    if (width <= 0 || height <= 0) {
      throw new Error("Canvas source has zero dimensions.");
    }
    return { drawable: source, width, height, cleanup: () => {} };
  }

  if (source instanceof Blob) {
    const objectUrl = URL.createObjectURL(source);
    try {
      const img = await loadImageFromUrl(objectUrl, true);
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width <= 0 || height <= 0) {
        URL.revokeObjectURL(objectUrl);
        throw new Error("Uploaded image has zero dimensions.");
      }
      return {
        drawable: img,
        width,
        height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      };
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  throw new Error("Unsupported image source type.");
}

/**
 * Fast Canvas Laplacian variance blur detector for live viewfinder & capture feedback.
 * Downsamples large frames to <= 320px on the longest edge so it runs in < 5ms.
 */
export function estimateSharpness(canvas: HTMLCanvasElement): SharpnessResult {
  const srcW = canvas.width;
  const srcH = canvas.height;
  if (srcW < 3 || srcH < 3) {
    return { score: 0, isBlurry: true };
  }

  const maxSampleEdge = 320;
  const longest = Math.max(srcW, srcH);
  const scale = longest > maxSampleEdge ? maxSampleEdge / longest : 1;
  const w = Math.max(3, Math.round(srcW * scale));
  const h = Math.max(3, Math.round(srcH * scale));

  let sampleCtx: CanvasRenderingContext2D | null = null;
  if (scale < 1) {
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = w;
    sampleCanvas.height = h;
    sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    if (!sampleCtx) {
      return { score: 0, isBlurry: true };
    }
    sampleCtx.drawImage(canvas, 0, 0, w, h);
  } else {
    sampleCtx = canvas.getContext("2d", { willReadFrequently: true });
    if (!sampleCtx) {
      return { score: 0, isBlurry: true };
    }
  }

  const { data } = sampleCtx.getImageData(0, 0, w, h);
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y++) {
    const rowOffset = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = rowOffset + x;
      const laplacian =
        gray[idx - w] +
        gray[idx - 1] -
        4 * gray[idx] +
        gray[idx + 1] +
        gray[idx + w];
      sum += laplacian;
      sumSq += laplacian * laplacian;
      count++;
    }
  }

  if (count === 0) {
    return { score: 0, isBlurry: true };
  }

  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  const score = Math.round(variance * 10) / 10;

  return {
    score,
    isBlurry: variance < SHARPNESS_THRESHOLD,
  };
}

/**
 * Applies paper-white normalization, subtle contrast boost, and gentle 3x3 sharpening
 * so dense 13-column invoice digits and faint row gaps stay sharp without halos.
 */
function enhanceBillReadability(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  contrast: number
): void {
  if (width < 3 || height < 3) return;

  const imageData = ctx.getImageData(0, 0, width, height);
  const dst = imageData.data;
  const src = new Uint8ClampedArray(dst);
  const sharpenAmount = 0.2;
  const centerWeight = 1 + 4 * sharpenAmount;
  const rowStride = width * 4;

  // Estimate paper background luminance (90th percentile sampled on a sparse stride)
  const hist = new Uint32Array(256);
  const pixelStep = Math.max(1, Math.floor((width * height) / 16000));
  for (let p = 0; p < width * height; p += pixelStep) {
    const off = p * 4;
    const lum = Math.min(255, Math.round(0.299 * src[off] + 0.587 * src[off + 1] + 0.114 * src[off + 2]));
    hist[lum] += 1;
  }
  const totalSamples = hist.reduce((a, b) => a + b, 0);
  let paperWhite = 240;
  let running = 0;
  const targetSample = Math.floor(totalSamples * 0.9);
  for (let v = 0; v < 256; v++) {
    running += hist[v];
    if (running >= targetSample) {
      paperWhite = Math.max(175, Math.min(255, v));
      break;
    }
  }
  const whiteGain = paperWhite < 250 ? 250 / paperWhite : 1;

  // Apply paper whitening + contrast across borders first
  for (let i = 0; i < dst.length; i += 4) {
    src[i] = clampByte((src[i] * whiteGain - 128) * contrast + 128);
    src[i + 1] = clampByte((src[i + 1] * whiteGain - 128) * contrast + 128);
    src[i + 2] = clampByte((src[i + 2] * whiteGain - 128) * contrast + 128);
  }
  dst.set(src);

  // Interior 3x3 sharpening pass
  for (let y = 1; y < height - 1; y++) {
    const row = y * rowStride;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x * 4;
      const top = idx - rowStride;
      const bottom = idx + rowStride;
      const left = idx - 4;
      const right = idx + 4;

      for (let c = 0; c < 3; c++) {
        const sharpened =
          src[idx + c] * centerWeight -
          (src[top + c] + src[bottom + c] + src[left + c] + src[right + c]) * sharpenAmount;
        dst[idx + c] = clampByte(sharpened);
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Finds contiguous low-ink whitespace valleys in a 1D ink projection array
 * and returns their center coordinates (in analysis-buffer pixels).
 */
export function findWhitespaceValleys(
  profile: Float32Array,
  startIdx: number,
  endIdx: number,
  options?: { minGap?: number; thresholdRatio?: number }
): number[] {
  const safeStart = Math.max(0, startIdx);
  const safeEnd = Math.min(profile.length, endIdx);
  if (safeEnd - safeStart < 10) return [];

  let sum = 0;
  let maxVal = 0;
  for (let i = safeStart; i < safeEnd; i++) {
    const v = profile[i];
    sum += v;
    if (v > maxVal) maxVal = v;
  }
  if (maxVal < 0.015) return [];

  const mean = sum / (safeEnd - safeStart);
  const threshold = Math.max(0.008, Math.min(mean * (options?.thresholdRatio ?? 0.45), maxVal * 0.25));
  const minGap = options?.minGap ?? 3;

  const valleys: number[] = [];
  let inValley = false;
  let vStart = 0;
  let seenInk = false;

  for (let i = safeStart; i < safeEnd; i++) {
    if (profile[i] <= threshold) {
      if (!inValley) {
        inValley = true;
        vStart = i;
      }
    } else {
      if (inValley && seenInk && i - vStart >= minGap) {
        valleys.push(Math.round((vStart + i - 1) / 2));
      }
      inValley = false;
      seenInk = true;
    }
  }
  if (inValley && seenInk && safeEnd - vStart >= minGap) {
    valleys.push(Math.round((vStart + safeEnd - 1) / 2));
  }
  return valleys;
}

function varianceOf(arr: Float32Array): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  const mean = sum / arr.length;
  let sq = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  return sq / arr.length;
}

function drawMarginBadge(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  fontSize: number
): void {
  const padX = Math.max(4, Math.round(fontSize * 0.35));
  const boxW = Math.round(label.length * fontSize * 0.65 + padX * 2);
  const boxH = Math.round(fontSize * 1.25);
  const clampedX = Math.max(1, Math.min(ctx.canvas.width - boxW - 1, Math.round(x)));
  const clampedY = Math.max(1, Math.min(ctx.canvas.height - boxH - 1, Math.round(y)));

  ctx.fillStyle = "rgba(0, 102, 180, 0.78)";
  ctx.fillRect(clampedX, clampedY, boxW, boxH);
  ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
  ctx.font = `bold ${fontSize}px monospace`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, clampedX + boxW / 2, clampedY + boxH / 2 + 0.5);
}

/**
 * Draws a non-destructive translucent alignment grid strictly inside ink-free
 * whitespace valleys between rows and columns, with matching R# labels on both
 * opposite edges so Vision LLMs stay locked to the exact row across wide tables.
 *
 * Automatically detects whether text lines run horizontally or vertically
 * (for 90-degree rotated invoices) so guides never slice across characters.
 */
function buildAlignmentGridCanvas(srcCanvas: HTMLCanvasElement): {
  canvas: HTMLCanvasElement;
  stats: AlignmentGridStats;
} {
  const width = srcCanvas.width;
  const height = srcCanvas.height;
  const gridCanvas = document.createElement("canvas");
  gridCanvas.width = width;
  gridCanvas.height = height;
  const ctx = gridCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      canvas: srcCanvas,
      stats: { applied: false, axis: "horizontal", rowGuideCount: 0, colGuideCount: 0, fallbackRulerOnly: false },
    };
  }
  ctx.drawImage(srcCanvas, 0, 0);

  if (width < 40 || height < 40) {
    return {
      canvas: gridCanvas,
      stats: { applied: false, axis: "horizontal", rowGuideCount: 0, colGuideCount: 0, fallbackRulerOnly: false },
    };
  }

  // Compute ink projection on a fast <= 640px analysis canvas (< 10ms)
  const maxAnalysis = 640;
  const longest = Math.max(width, height);
  const s = longest > maxAnalysis ? maxAnalysis / longest : 1;
  const aw = Math.max(16, Math.round(width * s));
  const ah = Math.max(16, Math.round(height * s));
  const scratch = document.createElement("canvas");
  scratch.width = aw;
  scratch.height = ah;
  const sCtx = scratch.getContext("2d", { willReadFrequently: true });
  if (!sCtx) {
    return {
      canvas: gridCanvas,
      stats: { applied: false, axis: "horizontal", rowGuideCount: 0, colGuideCount: 0, fallbackRulerOnly: false },
    };
  }
  sCtx.drawImage(srcCanvas, 0, 0, aw, ah);
  const { data } = sCtx.getImageData(0, 0, aw, ah);

  const rowInk = new Float32Array(ah);
  const colInk = new Float32Array(aw);
  for (let y = 0; y < ah; y++) {
    let rSum = 0;
    const rowOff = y * aw * 4;
    for (let x = 0; x < aw; x++) {
      const i = rowOff + x * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      // Threshold dark ink pixels (ignore faint paper grain)
      const isInk = lum < 170 ? 1 : 0;
      rSum += isInk;
      colInk[x] += isInk;
    }
    rowInk[y] = rSum / aw;
  }
  for (let x = 0; x < aw; x++) colInk[x] /= ah;

  const isVerticalText = varianceOf(colInk) > varianceOf(rowInk) * 1.45;
  const axis: "horizontal" | "vertical" = isVerticalText ? "vertical" : "horizontal";
  const fontSize = Math.max(11, Math.min(20, Math.round(longest * 0.011)));
  const invScaleX = width / aw;
  const invScaleY = height / ah;

  // Primary row guides (horizontal valleys when upright, vertical valleys when rotated 90 deg)
  const primaryProfile = isVerticalText ? colInk : rowInk;
  const primaryLen = isVerticalText ? aw : ah;
  const secondaryLen = isVerticalText ? ah : aw;
  const rawRowValleys = findWhitespaceValleys(
    primaryProfile,
    Math.floor(primaryLen * 0.06),
    Math.ceil(primaryLen * 0.94),
    { minGap: Math.max(2, Math.round(primaryLen * 0.005)), thresholdRatio: 0.42 }
  );

  // Merge valleys that are too tightly packed (< 1.8% of primary span)
  const minRowStep = Math.max(8, Math.round(primaryLen * 0.018));
  const rowValleys: number[] = [];
  for (const v of rawRowValleys) {
    if (rowValleys.length === 0 || v - rowValleys[rowValleys.length - 1] >= minRowStep) {
      rowValleys.push(v);
    }
  }

  let rowGuideCount = 0;
  let colGuideCount = 0;
  let fallbackRulerOnly = false;

  ctx.save();
  if (rowValleys.length >= 3 && rowValleys.length <= 45) {
    ctx.strokeStyle = "rgba(0, 120, 212, 0.34)";
    ctx.lineWidth = Math.max(1, Math.round(longest / 1600));
    ctx.setLineDash([]);

    for (let idx = 0; idx < rowValleys.length; idx++) {
      const pos = isVerticalText ? rowValleys[idx] * invScaleX : rowValleys[idx] * invScaleY;
      ctx.beginPath();
      if (isVerticalText) {
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, height);
      } else {
        ctx.moveTo(0, pos);
        ctx.lineTo(width, pos);
      }
      ctx.stroke();
      rowGuideCount++;

      // Draw matching R# label on both opposite edges for each band between guides
      if (idx + 1 < rowValleys.length && idx < 40) {
        const nextPos = isVerticalText ? rowValleys[idx + 1] * invScaleX : rowValleys[idx + 1] * invScaleY;
        const mid = (pos + nextPos) / 2;
        const label = `R${idx + 1}`;
        if (isVerticalText) {
          drawMarginBadge(ctx, label, mid - fontSize, 4, fontSize);
          drawMarginBadge(ctx, label, mid - fontSize, height - fontSize * 1.4, fontSize);
        } else {
          drawMarginBadge(ctx, label, 4, mid - fontSize * 0.6, fontSize);
          drawMarginBadge(ctx, label, width - label.length * fontSize * 0.65 - 12, mid - fontSize * 0.6, fontSize);
        }
      }
    }

    // Secondary vertical column gutters (computed strictly across detected table band)
    const bandStart = rowValleys[0];
    const bandEnd = rowValleys[rowValleys.length - 1];
    const secProfile = new Float32Array(secondaryLen);
    for (let sIdx = 0; sIdx < secondaryLen; sIdx++) {
      let sum = 0;
      for (let pIdx = bandStart; pIdx < bandEnd; pIdx++) {
        const x = isVerticalText ? pIdx : sIdx;
        const y = isVerticalText ? sIdx : pIdx;
        const off = (y * aw + x) * 4;
        const lum = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
        if (lum < 170) sum += 1;
      }
      secProfile[sIdx] = sum / Math.max(1, bandEnd - bandStart);
    }

    const rawColValleys = findWhitespaceValleys(
      secProfile,
      Math.floor(secondaryLen * 0.04),
      Math.ceil(secondaryLen * 0.96),
      { minGap: Math.max(4, Math.round(secondaryLen * 0.01)), thresholdRatio: 0.35 }
    );
    const minColStep = Math.max(12, Math.round(secondaryLen * 0.03));
    const colValleys: number[] = [];
    for (const v of rawColValleys) {
      if (colValleys.length === 0 || v - colValleys[colValleys.length - 1] >= minColStep) {
        colValleys.push(v);
      }
    }

    if (colValleys.length > 0 && colValleys.length <= 20) {
      ctx.strokeStyle = "rgba(15, 118, 110, 0.25)";
      ctx.lineWidth = Math.max(1, Math.round(longest / 1800));
      ctx.setLineDash([6, 4]);
      const p0 = isVerticalText ? bandStart * invScaleX : bandStart * invScaleY;
      const p1 = isVerticalText ? bandEnd * invScaleX : bandEnd * invScaleY;
      for (const cv of colValleys) {
        const cPos = isVerticalText ? cv * invScaleY : cv * invScaleX;
        ctx.beginPath();
        if (isVerticalText) {
          ctx.moveTo(p0, cPos);
          ctx.lineTo(p1, cPos);
        } else {
          ctx.moveTo(cPos, p0);
          ctx.lineTo(cPos, p1);
        }
        ctx.stroke();
        colGuideCount++;
      }
    }
  } else {
    // Skewed/noisy fallback: faint margin tick rulers ONLY so text is never crossed
    fallbackRulerOnly = true;
    const ticks = 12;
    ctx.strokeStyle = "rgba(0, 120, 212, 0.45)";
    ctx.lineWidth = Math.max(1, Math.round(longest / 1500));
    const tickLen = Math.max(14, Math.round(secondaryLen * (isVerticalText ? invScaleY : invScaleX) * 0.025));
    for (let t = 1; t < ticks; t++) {
      const frac = t / ticks;
      const pos = isVerticalText ? frac * width : frac * height;
      ctx.beginPath();
      if (isVerticalText) {
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, tickLen);
        ctx.moveTo(pos, height - tickLen);
        ctx.lineTo(pos, height);
      } else {
        ctx.moveTo(0, pos);
        ctx.lineTo(tickLen, pos);
        ctx.moveTo(width - tickLen, pos);
        ctx.lineTo(width, pos);
      }
      ctx.stroke();
      const label = `R${t}`;
      if (isVerticalText) {
        drawMarginBadge(ctx, label, pos - fontSize * 0.6, tickLen + 2, Math.max(10, fontSize - 2));
        drawMarginBadge(ctx, label, pos - fontSize * 0.6, height - tickLen - fontSize * 1.4, Math.max(10, fontSize - 2));
      } else {
        drawMarginBadge(ctx, label, tickLen + 2, pos - fontSize * 0.6, Math.max(10, fontSize - 2));
        drawMarginBadge(ctx, label, width - tickLen - label.length * fontSize * 0.65 - 8, pos - fontSize * 0.6, Math.max(10, fontSize - 2));
      }
    }
  }
  ctx.restore();

  return {
    canvas: gridCanvas,
    stats: {
      applied: true,
      axis,
      rowGuideCount,
      colGuideCount,
      fallbackRulerOnly,
    },
  };
}

/**
 * Client-side HTML5 Canvas pre-processor (0 MB server RAM).
 * Resizes longest edge to <= maxEdge (default 2048px), checks sharpness,
 * applies paper-white normalization + subtle sharpening, and produces both
 * the clean preview (`dataUrl`/`image_b64`) and an ink-valley alignment grid
 * overlay (`grid_dataUrl`/`grid_image_b64`) for dense borderless invoices.
 */
export async function optimizeBillImage(
  source: File | Blob | HTMLVideoElement | HTMLCanvasElement | string,
  options?: OptimizeBillImageOptions
): Promise<OptimizedBillImageResult> {
  const maxEdge = options?.maxEdge ?? DEFAULT_MAX_EDGE;
  const quality = options?.quality ?? DEFAULT_QUALITY;
  const contrast = options?.contrast ?? DEFAULT_CONTRAST;
  const enableAlignmentGrid = options?.enableAlignmentGrid ?? true;

  const { drawable, width: srcWidth, height: srcHeight, cleanup } =
    await resolveDrawableSource(source);

  try {
    const longest = Math.max(srcWidth, srcHeight);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Could not initialize 2D canvas context.");
    }

    // White background ensures transparent PNGs convert cleanly to JPEG
    ctx.fillStyle = "rgb(255, 255, 255)";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(drawable, 0, 0, width, height);

    const sharpness = estimateSharpness(canvas);
    enhanceBillReadability(ctx, width, height, contrast);

    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const image_b64 = stripDataUrlPrefix(dataUrl);

    let grid_dataUrl = dataUrl;
    let grid_image_b64 = image_b64;
    let alignmentGrid: AlignmentGridStats = {
      applied: false,
      axis: "horizontal",
      rowGuideCount: 0,
      colGuideCount: 0,
      fallbackRulerOnly: false,
    };
    if (enableAlignmentGrid) {
      const gridResult = buildAlignmentGridCanvas(canvas);
      alignmentGrid = gridResult.stats;
      grid_dataUrl = gridResult.canvas.toDataURL("image/jpeg", quality);
      grid_image_b64 = stripDataUrlPrefix(grid_dataUrl);
    }

    const byteSize = estimateBase64ByteSize(grid_image_b64);

    return {
      image_b64,
      dataUrl,
      grid_image_b64,
      grid_dataUrl,
      alignmentGrid,
      width,
      height,
      byteSize,
      sharpness,
    };
  } finally {
    cleanup();
  }
}

/**
 * Rotates a dataUrl image 90 degrees clockwise on an HTML5 Canvas,
 * recomputes the alignment grid overlay, and returns both clean and grid JPEGs.
 */
export async function rotateImage90(
  dataUrl: string,
  options?: { enableAlignmentGrid?: boolean; quality?: number }
): Promise<RotatedBillImageResult> {
  const img = await loadImageFromUrl(dataUrl, false);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;
  const quality = options?.quality ?? DEFAULT_QUALITY;
  const enableAlignmentGrid = options?.enableAlignmentGrid ?? true;

  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error("Cannot rotate an empty image.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = srcHeight;
  canvas.height = srcWidth;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context for rotation.");
  }

  ctx.fillStyle = "rgb(255, 255, 255)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -srcWidth / 2, -srcHeight / 2, srcWidth, srcHeight);

  const rotatedDataUrl = canvas.toDataURL("image/jpeg", quality);
  const image_b64 = stripDataUrlPrefix(rotatedDataUrl);

  let grid_dataUrl = rotatedDataUrl;
  let grid_image_b64 = image_b64;
  let alignmentGrid: AlignmentGridStats = {
    applied: false,
    axis: "horizontal",
    rowGuideCount: 0,
    colGuideCount: 0,
    fallbackRulerOnly: false,
  };
  if (enableAlignmentGrid) {
    const gridResult = buildAlignmentGridCanvas(canvas);
    alignmentGrid = gridResult.stats;
    grid_dataUrl = gridResult.canvas.toDataURL("image/jpeg", quality);
    grid_image_b64 = stripDataUrlPrefix(grid_dataUrl);
  }

  return {
    image_b64,
    dataUrl: rotatedDataUrl,
    grid_image_b64,
    grid_dataUrl,
    alignmentGrid,
    width: canvas.width,
    height: canvas.height,
  };
}
