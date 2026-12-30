import { describe, expect, it, vi } from "vitest";

import { requestGoogleOAuthUrl } from "../client/authBridge.js";

describe("Google OAuth routing", () => {
  it("requests Google OAuth initialization directly from the PLAYPAUSE server endpoint", async () => {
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
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/public/auth/google/url",
        expect.objectContaining({ method: "GET", credentials: "include" }),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
