/**
 * Typed API Client for VyaparVoice v2.0
 * Parses standard ErrorEnvelope contracts and surfaces degraded_mode flags.
 */

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    degraded_mode: boolean;
  };
}

export class ApiError extends Error {
  public readonly code: string;
  public readonly degradedMode: boolean;
  public readonly status: number;

  constructor(code: string, message: string, degradedMode: boolean = false, status: number = 500) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.degradedMode = degradedMode;
    this.status = status;
  }
}

export interface ApiResponse<T> {
  data: T;
  degradedMode: boolean;
  status: number;
}

export interface RequestOptions extends RequestInit {
  token?: string;
}

/**
 * Normalizes and executes a typed fetch request against /api
 */
export async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<ApiResponse<T>> {
  const { token, headers: customHeaders, ...fetchOptions } = options;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...((customHeaders as Record<string, string>) || {}),
  };

  const effectiveToken =
    token ||
    (typeof window !== "undefined" && window.localStorage
      ? localStorage.getItem("vyaparvoice_token")
      : null);

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  }

  // Ensure leading slash if relative
  const url = endpoint.startsWith("http") ? endpoint : endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

  const response = await fetch(url, {
    ...fetchOptions,
    headers,
  });

  // Extract degraded_mode header if surfaced by gateway or service
  const degradedHeader = response.headers.get("x-degraded-mode");
  let isDegraded = degradedHeader === "true" || degradedHeader === "1";

  let body: any = null;
  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    try {
      body = await response.json();
    } catch {
      body = null;
    }
  } else {
    try {
      const text = await response.text();
      body = text ? { raw: text } : null;
    } catch {
      body = null;
    }
  }

  // Check if body signals degraded_mode
  if (body && typeof body === "object") {
    if (body.degraded_mode === true || (body.error && body.error.degraded_mode === true)) {
      isDegraded = true;
    }
  }

  if (!response.ok) {
    if (body && body.error && typeof body.error === "object") {
      const envelope = body as ErrorEnvelope;
      throw new ApiError(
        envelope.error.code || "UNKNOWN_ERROR",
        envelope.error.message || `API error ${response.status}`,
        envelope.error.degraded_mode || isDegraded,
        response.status
      );
    }

    throw new ApiError(
      "HTTP_ERROR",
      (body && body.message) || response.statusText || `Request failed with status ${response.status}`,
      isDegraded,
      response.status
    );
  }

  return {
    data: body as T,
    degradedMode: isDegraded,
    status: response.status,
  };
}

export const apiClient = {
  get: <T>(endpoint: string, options?: RequestOptions) =>
    apiRequest<T>(endpoint, { ...options, method: "GET" }),
  post: <T>(endpoint: string, body?: any, options?: RequestOptions) =>
    apiRequest<T>(endpoint, {
      ...options,
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    }),
  put: <T>(endpoint: string, body?: any, options?: RequestOptions) =>
    apiRequest<T>(endpoint, {
      ...options,
      method: "PUT",
      body: body ? JSON.stringify(body) : undefined,
    }),
  delete: <T>(endpoint: string, options?: RequestOptions) =>
    apiRequest<T>(endpoint, { ...options, method: "DELETE" }),
};
