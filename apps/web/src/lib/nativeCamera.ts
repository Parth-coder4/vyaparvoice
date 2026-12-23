"use client";

import { Capacitor } from "@capacitor/core";

/**
 * Captures or selects a bill photo using `@capacitor/camera` when running
 * inside a native Capacitor app. Returns a data URL string or null if cancelled
 * or running on web (callers fall back to `<input type="file">`).
 */
export async function captureBillPhotoNative(): Promise<string | null> {
  let isNative = false;
  try {
    isNative = typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }
  if (!isNative) {
    return null;
  }

  const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
  const photo = await Camera.getPhoto({
    quality: 88,
    allowEditing: false,
    correctOrientation: true,
    resultType: CameraResultType.DataUrl,
    source: CameraSource.Prompt,
  });

  return photo?.dataUrl || null;
}
