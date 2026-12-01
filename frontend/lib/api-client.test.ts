import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/frontend/lib/firebase", () => ({ getClientFirebase: () => ({ appCheck: null }) }));

describe("apiFetch offline guard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses immediately while offline and never calls the network (nothing is queued)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("navigator", { onLine: false });
    vi.stubGlobal("fetch", fetchSpy);
    const { apiFetch, ApiClientError } = await import("./api-client");
    const error = await apiFetch("/api/slips/x/finalize", { body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as InstanceType<typeof ApiClientError>).code).toBe("offline");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("calls the API when online", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", fetchSpy);
    const { apiFetch } = await import("./api-client");
    await expect(apiFetch("/api/auth/me")).resolves.toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});
