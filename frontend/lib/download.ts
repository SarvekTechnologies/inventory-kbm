"use client";

import { getToken } from "firebase/app-check";
import { ApiClientError } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";

/**
 * Download a file from an internal GET route (e.g. an Excel export) with the
 * same App Check header as other API calls, then save it via an object URL.
 */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const headers: Record<string, string> = {};
  const { appCheck } = getClientFirebase();
  if (appCheck) {
    try {
      headers["X-Firebase-AppCheck"] = (await getToken(appCheck, false)).token;
    } catch {
      /* server decides */
    }
  }
  const res = await fetch(path, { headers, credentials: "same-origin" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiClientError(res.status, body?.error?.code ?? "http-error", body?.error?.message ?? `Download failed (${res.status}).`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
