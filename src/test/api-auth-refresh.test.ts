import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../client/api.js";
import * as authBridge from "../client/authBridge.js";

describe("api() 401 authentication_required recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refreshes the session token once and retries a protected request on 401 authentication_required", async () => {
    vi.spyOn(authBridge, "getAccessToken").mockResolvedValue("expired-token");
    const refreshSpy = vi
      .spyOn(authBridge, "refreshAccessToken")
      .mockResolvedValue("fresh-token");
    const expiredSpy = vi.fn();
    window.addEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ error: "authentication_required" }, { status: 401 }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true }, { status: 200 }));

    try {
      const result = await api<{ ok: boolean }>("/api/public/bootstrap");
      expect(result).toEqual({ ok: true });
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const retryHeaders = new Headers(fetchSpy.mock.calls[1]?.[1]?.headers);
      expect(retryHeaders.get("Authorization")).toBe("Bearer fresh-token");
      expect(expiredSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);
    }
  });

  it("emits playpause:auth-expired and throws ApiError when token refresh fails", async () => {
    vi.spyOn(authBridge, "getAccessToken").mockResolvedValue("expired-token");
    vi.spyOn(authBridge, "refreshAccessToken").mockResolvedValue(null);
    const clearSpy = vi.spyOn(authBridge, "clearCachedSupabaseToken");
    const expiredSpy = vi.fn();
    window.addEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ error: "authentication_required" }, { status: 401 }),
    );

    try {
      await expect(api("/api/public/cafe/orders")).rejects.toMatchObject({
        name: "ApiError",
        status: 401,
        code: "authentication_required",
      } satisfies Partial<ApiError>);
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(expiredSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);
    }
  });

  it("does not trigger refresh or auth-expired for /api/public/auth/* or /api/public/me", async () => {
    const refreshSpy = vi.spyOn(authBridge, "refreshAccessToken").mockResolvedValue("fresh-token");
    const expiredSpy = vi.fn();
    window.addEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ error: "authentication_required" }, { status: 401 }),
    );

    try {
      await expect(api("/api/public/auth/unlock", { method: "POST", body: "{}" })).rejects.toThrow(
        ApiError,
      );
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(expiredSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(authBridge.AUTH_EXPIRED_EVENT, expiredSpy);
    }
  });
});
