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

export interface CheckoutItem {
  sku_id: string;
  qty: number;
  unit: string;
  batch_no?: string;
}

export interface CheckoutCommitPayload {
  store_id?: string;
  mode?: "kirana" | "medical" | "electrical";
  client_receipt_id: string;
  track: "gst_pakka" | "estimate" | "kaccha_ledger";
  payment_mode: string;
  customer_id?: string;
  customer_name?: string;
  create_customer?: boolean;
  items: CheckoutItem[];
}

export interface CheckoutReceiptResponse {
  receipt_id: string;
  store_name: string;
  device_key: string;
  mode: "kirana" | "medical" | "electrical";
  track: "gst_pakka" | "estimate";
  payment_mode: string;
  customer_name?: string | null;
  items: Array<Record<string, unknown>>;
  subtotal_paise: number;
  gst_paise: number;
  total_paise: number;
  prev_due_paise: number;
  new_due_paise: number;
  ledger_seq_id: number;
  event_hash: string;
  prev_hash: string;
  created_at: string;
  short_hash: string;
}

export class ApiError extends Error {
  public readonly code: string;
  public readonly degradedMode: boolean;
  public readonly status: number;
  public readonly isNetworkError: boolean;

  constructor(
    code: string,
    message: string,
    degradedMode: boolean = false,
    status: number = 500,
    isNetworkError: boolean = false
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.degradedMode = degradedMode;
    this.status = status;
    this.isNetworkError = isNetworkError;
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

const NETWORK_ERROR_STATUSES = new Set([502, 503, 504]);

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

  const storedToken =
    typeof window !== "undefined" && window.localStorage
      ? localStorage.getItem("vyaparvoice_token")
      : null;

  const effectiveToken =
    token ||
    storedToken ||
    "offline-demo-bearer-token-1234";

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  }

  // Ensure leading slash if relative
  const url = endpoint.startsWith("http") ? endpoint : endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      headers,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Network request failed";
    throw new ApiError("NETWORK_ERROR", message, true, 0, true);
  }

  if (!response) {
    throw new ApiError("NETWORK_ERROR", "No response received from server", true, 0, true);
  }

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
    if (response.status === 401 && typeof window !== "undefined" && window.localStorage) {
      try {
        localStorage.removeItem("vyaparvoice_token");
      } catch {
        // Ignore localStorage cleanup errors
      }
    }
    const isNetworkError = NETWORK_ERROR_STATUSES.has(response.status);

    if (body && body.error && typeof body.error === "object") {
      const envelope = body as ErrorEnvelope;
      throw new ApiError(
        envelope.error.code || (isNetworkError ? "NETWORK_ERROR" : "UNKNOWN_ERROR"),
        envelope.error.message || `API error ${response.status}`,
        envelope.error.degraded_mode || isDegraded,
        response.status,
        isNetworkError
      );
    }

    const detailMessage =
      body && typeof body.detail === "string"
        ? body.detail
        : body && Array.isArray(body.detail)
          ? body.detail.map((d: any) => d?.msg || String(d)).join("; ")
          : null;

    throw new ApiError(
      isNetworkError ? "NETWORK_ERROR" : "HTTP_ERROR",
      detailMessage || (body && body.message) || response.statusText || `Request failed with status ${response.status}`,
      isDegraded,
      response.status,
      isNetworkError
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
