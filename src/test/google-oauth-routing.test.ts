import { describe, expect, it, vi } from "vitest";

import { requestGoogleOAuthUrl } from "../client/authBridge.js";

describe("Google OAuth routing (server-probed Supabase primary, fallback & safe errors)", () => {
  it("returns the server-verified Google OAuth configuration (supabase, popup, or unconfigured)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        mode: "supabase",
      }),
    );
    try {
      const result = await requestGoogleOAuthUrl();
      expect(result.mode).toBe("supabase");
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/public/auth/google/url",
        expect.objectContaining({ method: "GET", credentials: "include" }),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("returns unconfigured cleanly when server probe reports missing OAuth secret instead of opening a broken popup", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        mode: "unconfigured",
        message: "Google Sign-In requires a Google OAuth Client ID and Client Secret.",
      }),
    );
    try {
      const result = await requestGoogleOAuthUrl();
      expect(result.mode).toBe("unconfigured");
      expect(result.message).toContain("Client Secret");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("returns oauth_popup fallback when configured on server", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        mode: "oauth_popup",
        url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=test",
        redirectUri: "https://example.run.app/auth/callback",
      }),
    );
    try {
      const result = await requestGoogleOAuthUrl();
      expect(result.mode).toBe("oauth_popup");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
