import { afterEach, describe, expect, it } from "vitest";
import { routes as authRoutes } from "../server/api/auth.server.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";
import serverEntry from "../server.js";

describe("Google OAuth 2.0 & credential authentication routing", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("exposes both credential and Google OAuth API routes in auth.server.ts", () => {
    const patterns = authRoutes.map((r) => `${r.method} ${r.pattern}`);
    expect(patterns).toContain("POST /api/auth/login");
    expect(patterns).toContain("POST /api/auth/unlock");
    expect(patterns).toContain("POST /api/auth/setup-owner");
    expect(patterns).toContain("GET /api/me");
    expect(patterns).toContain("GET /api/auth/google/url");
    expect(patterns).toContain("POST /api/auth/google/session");
  });

  it("returns unconfigured or oauth_popup mode from mock /api/auth/google/url and validates session handoff", async () => {
    delete process.env["APP_URL"];
    delete process.env["GOOGLE_CLIENT_ID"];
    delete process.env["GOOGLE_CLIENT_SECRET"];

    const unconfiguredRes = await handleMockApiRequest(
      "GET",
      "/api/auth/google/url",
      new Request("http://localhost:3000/api/auth/google/url"),
    );
    expect(unconfiguredRes.status).toBe(200);
    const unconfiguredJson = await unconfiguredRes.json();
    expect(unconfiguredJson.mode).toBe("unconfigured");
    expect(unconfiguredJson.redirectUri).toBe("http://localhost:3000/auth/callback");

    process.env["APP_URL"] = "https://example-playpause.run.app";
    process.env["GOOGLE_CLIENT_ID"] = "client-id-test";
    process.env["GOOGLE_CLIENT_SECRET"] = "client-secret-test";

    const popupRes = await handleMockApiRequest(
      "GET",
      "/api/auth/google/url",
      new Request("https://example-playpause.run.app/api/auth/google/url"),
    );
    expect(popupRes.status).toBe(200);
    const popupJson = await popupRes.json();
    expect(popupJson.mode).toBe("oauth_popup");
    expect(popupJson.redirectUri).toBe("https://example-playpause.run.app/auth/callback");
    expect(String(popupJson.url)).toContain("https://accounts.google.com/o/oauth2/v2/auth");

    const sessionRes = await handleMockApiRequest(
      "POST",
      "/api/auth/google/session",
      new Request("https://example-playpause.run.app/api/auth/google/session", {
        method: "POST",
        headers: { Origin: "https://example-playpause.run.app" },
      }),
    );
    expect(sessionRes.status).toBe(401);
  });

  it("routes /auth/callback and /auth/callback/ directly in server entry", async () => {
    for (const path of ["/auth/callback", "/auth/callback/"]) {
      const res = await serverEntry.fetch(
        new Request(`https://example-playpause.run.app${path}?error=access_denied`),
        undefined,
        undefined,
      );
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain("OAUTH_AUTH_ERROR");
    }
  });
});
