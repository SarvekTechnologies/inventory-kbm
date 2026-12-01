import { getToken } from "firebase/app-check";
import { getClientFirebase } from "@/frontend/lib/firebase";

/** Browser-side fetch for our own /api routes. */

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Structured detail from the server, e.g. StockShortage[] on insufficient-stock. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

const APP_CHECK_HEADER = "X-Firebase-AppCheck";

async function appCheckHeader(): Promise<Record<string, string>> {
  const { appCheck } = getClientFirebase();
  if (!appCheck) return {};
  try {
    const { token } = await getToken(appCheck, false);
    return { [APP_CHECK_HEADER]: token };
  } catch {
    return {}; // the server decides whether a missing token is acceptable
  }
}

/**
 * JSON request to an internal API route: attaches the App Check token,
 * sends cookies (same-origin), and turns error bodies into ApiClientError.
 * Never retried automatically — callers decide.
 */
export async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  // Read-only offline mode: never attempt (or queue) a write without a connection.
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiClientError(0, "offline", "You're offline. Reconnect to save changes.");
  }
  const headers: Record<string, string> = { ...(await appCheckHeader()) };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      signal: init.signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiClientError(0, "network-error", "Network error. Check your connection and try again.");
  }

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiClientError(
      response.status,
      err?.code ?? "http-error",
      err?.message ?? `Request failed (${response.status}).`,
      err?.details,
    );
  }
  return data as T;
}
