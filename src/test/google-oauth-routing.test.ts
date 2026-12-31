import { describe, expect, it } from "vitest";
import { routes as authRoutes } from "../server/api/auth.server.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

describe("Credential-only authentication (Google OAuth removed)", () => {
  it("does not expose Google OAuth API routes in auth.server.ts", () => {
    const patterns = authRoutes.map((r) => `${r.method} ${r.pattern}`);
    expect(patterns).toContain("POST /api/auth/login");
    expect(patterns).toContain("POST /api/auth/unlock");
    expect(patterns).toContain("GET /api/me");
    expect(patterns).not.toContain("GET /api/auth/google/url");
    expect(patterns).not.toContain("POST /api/auth/google/session");
  });

  it("returns 404 for removed Google OAuth endpoints in mock API handler", async () => {
    const urlRes = await handleMockApiRequest(
      "GET",
      "/api/auth/google/url",
      new Request("http://localhost:3000/api/auth/google/url"),
    );
    expect(urlRes.status).toBe(404);

    const sessionRes = await handleMockApiRequest(
      "POST",
      "/api/auth/google/session",
      new Request("http://localhost:3000/api/auth/google/session", { method: "POST" }),
    );
    expect(sessionRes.status).toBe(404);
  });
});
