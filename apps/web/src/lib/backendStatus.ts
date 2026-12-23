import { useSyncExternalStore } from "react";

export type BackendConnectionState = "idle" | "online" | "waking" | "offline";

export interface BackendStatusSnapshot {
  state: BackendConnectionState;
  isOffline: boolean;
  isWakingUp: boolean;
  lastError: string | null;
}

let inFlightSlowCount = 0;
let currentState: BackendConnectionState = "idle";
let currentLastError: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function getNavigatorOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

let cachedSnapshot: BackendStatusSnapshot = {
  state: "idle",
  isOffline: false,
  isWakingUp: false,
  lastError: null,
};

function updateSnapshot(): void {
  const isOffline = getNavigatorOffline() || currentState === "offline";
  const isWakingUp = !isOffline && (currentState === "waking" || inFlightSlowCount > 0);
  const nextState: BackendConnectionState = isOffline
    ? "offline"
    : isWakingUp
      ? "waking"
      : currentState;

  if (
    cachedSnapshot.state === nextState &&
    cachedSnapshot.isOffline === isOffline &&
    cachedSnapshot.isWakingUp === isWakingUp &&
    cachedSnapshot.lastError === currentLastError
  ) {
    return;
  }

  cachedSnapshot = {
    state: nextState,
    isOffline,
    isWakingUp,
    lastError: currentLastError,
  };
  emit();
}

export function markBackendWaking(): void {
  inFlightSlowCount += 1;
  if (currentState !== "offline") {
    currentState = "waking";
  }
  updateSnapshot();
}

export function markBackendSlowDone(): void {
  inFlightSlowCount = Math.max(0, inFlightSlowCount - 1);
  if (inFlightSlowCount === 0 && currentState === "waking") {
    currentState = "online";
  }
  updateSnapshot();
}

export function markBackendOnline(): void {
  currentState = "online";
  currentLastError = null;
  updateSnapshot();
}

export function markBackendOffline(errorMessage?: string): void {
  currentState = "offline";
  currentLastError = errorMessage || "Network unavailable";
  updateSnapshot();
}

export function subscribeBackendStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBackendStatusSnapshot(): BackendStatusSnapshot {
  return cachedSnapshot;
}

const SERVER_SNAPSHOT: BackendStatusSnapshot = {
  state: "idle",
  isOffline: false,
  isWakingUp: false,
  lastError: null,
};

export function useBackendStatus(): BackendStatusSnapshot {
  return useSyncExternalStore(
    subscribeBackendStatus,
    getBackendStatusSnapshot,
    () => SERVER_SNAPSHOT
  );
}
