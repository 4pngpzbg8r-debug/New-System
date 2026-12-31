import { afterEach, describe, expect, it } from "vitest";
import { routes as authRoutes } from "../server/api/auth.server.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";
import serverEntry from "../server.js";

describe("Credential-only authentication routing (Google OAuth removed)", () => {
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

  it("exposes credential auth routes and excludes removed Google OAuth routes in auth.server.ts", () => {
    const patterns = authRoutes.map((r) => `${r.method} ${r.pattern}`);
    expect(patterns).toContain("POST /api/auth/login");
    expect(patterns).toContain("POST /api/auth/unlock");
    expect(patterns).toContain("POST /api/auth/setup-owner");
    expect(patterns).toContain("GET /api/me");
    expect(patterns).not.toContain("GET /api/auth/google/url");
    expect(patterns).not.toContain("POST /api/auth/google/session");
  });

  it("returns 404 for removed Google OAuth endpoints in mock.server.ts", async () => {
    const urlRes = await handleMockApiRequest(
      "GET",
      "/api/auth/google/url",
      new Request("http://localhost:3000/api/auth/google/url"),
    );
    expect(urlRes.status).toBe(404);

    const sessionRes = await handleMockApiRequest(
      "POST",
      "/api/auth/google/session",
      new Request("http://localhost:3000/api/auth/google/session", {
        method: "POST",
        headers: { Origin: "http://localhost:3000" },
      }),
    );
    expect(sessionRes.status).toBe(404);
  });

  it("no longer intercepts /auth/callback as a Google OAuth route in server entry", async () => {
    const res = await serverEntry.fetch(
      new Request("https://example-playpause.run.app/auth/callback?error=access_denied"),
      undefined,
      undefined,
    );
    const body = await res.text();
    expect(body).not.toContain("OAUTH_AUTH_ERROR");
  });
});
