import { afterEach, describe, expect, it } from "vitest";
import {
  applyAuthTokens,
  clearStandaloneSession,
  getAccessToken,
  isStandaloneSession,
  isSupabaseJwt,
} from "../client/authBridge.js";
import {
  OAUTH_STATE_COOKIE,
  consumeGoogleOAuthState,
  createGoogleOAuthState,
  handleGoogleOAuthCallback,
  handleGoogleOAuthSessionExchange,
  handleGoogleOAuthUrlRequest,
  hashPassword,
  signStandaloneToken,
  verifyPassword,
  verifyStandaloneToken,
} from "../server/oauth.server.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

describe("Standalone Published Auth & Google OAuth 2.0", () => {
  afterEach(() => {
    clearStandaloneSession();
    delete process.env["GOOGLE_CLIENT_ID"];
    delete process.env["GOOGLE_CLIENT_SECRET"];
    delete process.env["APP_URL"];
  });

  it("hashes and verifies passwords with scrypt and rejects invalid passwords", () => {
    const hash = hashPassword("StrongPass#2026");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("StrongPass#2026", hash)).toBe(true);
    expect(verifyPassword("WrongPass", hash)).toBe(false);
    expect(verifyPassword("", hash)).toBe(false);
  });

  it("signs and verifies stateless HMAC standalone tokens and rejects tampered tokens", () => {
    const token = signStandaloneToken("owner-waelyoussef", 1);
    expect(token.startsWith("pp1.")).toBe(true);
    expect(isSupabaseJwt(token)).toBe(false);

    const verified = verifyStandaloneToken(token);
    expect(verified).toEqual({ userId: "owner-waelyoussef", sessionVersion: 1 });

    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifyStandaloneToken(tampered)).toBeNull();
  });

  it("applies standalone tokens in authBridge without triggering Supabase Invalid JWT errors", async () => {
    const token = signStandaloneToken("owner-waelyoussef", 1);
    const mode = await applyAuthTokens({
      access_token: token,
      refresh_token: token,
      mode: "standalone",
    });
    expect(mode).toBe("standalone");
    expect(isStandaloneSession()).toBe(true);
    expect(await getAccessToken()).toBe(token);
  });

  it("authenticates standalone owner by username or email and sets HttpOnly session cookie", async () => {
    const res = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef.com@gmail.com", password: "TestPassword123" }),
      }),
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.mode).toBe("standalone");
    expect(payload.access_token).toMatch(/^pp1\./);
    expect(res.headers.get("Set-Cookie")).toContain("playpause_session=");
    expect(res.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(res.headers.get("Set-Cookie")).toContain("SameSite=None");

    const badRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "NotTheRightPassword" }),
      }),
    );
    expect(badRes.status).toBe(401);
  });

  it("disambiguates Owner and Admin accounts sharing an email or display name via hashed passwords", async () => {
    const prevStore = globalThis.__playpauseMockStore;
    const prevOwnerPass = process.env["PLAYPAUSE_OWNER_PASSWORD"];
    const prevAdminPass = process.env["PLAYPAUSE_ADMIN_PASSWORD"];
    try {
      globalThis.__playpauseMockStore = undefined;
      process.env["PLAYPAUSE_OWNER_PASSWORD"] = "OwnerFixture#1";
      process.env["PLAYPAUSE_ADMIN_PASSWORD"] = "AdminFixture#2";

      const ownerRes = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: "waelyoussef.com@gmail.com", password: "OwnerFixture#1" }),
        }),
      );
      expect(ownerRes.status).toBe(200);
      const ownerPayload = await ownerRes.json();
      expect(verifyStandaloneToken(ownerPayload.access_token)?.userId).toBe("owner-waelyoussef");

      const adminRes = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: "waelyoussef.com@gmail.com", password: "AdminFixture#2" }),
        }),
      );
      expect(adminRes.status).toBe(200);
      const adminPayload = await adminRes.json();
      expect(verifyStandaloneToken(adminPayload.access_token)?.userId).toBe("admin-drwael");

      const adminByNameRes = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: "Wael Youssef", password: "AdminFixture#2" }),
        }),
      );
      expect(adminByNameRes.status).toBe(200);
      expect(verifyStandaloneToken((await adminByNameRes.json()).access_token)?.userId).toBe(
        "admin-drwael",
      );

      const unlockAdminRes = await handleMockApiRequest(
        "POST",
        "/api/auth/unlock",
        new Request("http://localhost:3000/api/auth/unlock", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminPayload.access_token}`,
          },
          body: JSON.stringify({ password: "AdminFixture#2" }),
        }),
      );
      expect(unlockAdminRes.status).toBe(200);

      const wrongPassRes = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: "waelyoussef.com@gmail.com", password: "WrongFixture#3" }),
        }),
      );
      expect(wrongPassRes.status).toBe(401);
    } finally {
      globalThis.__playpauseMockStore = prevStore;
      if (prevOwnerPass === undefined) delete process.env["PLAYPAUSE_OWNER_PASSWORD"];
      else process.env["PLAYPAUSE_OWNER_PASSWORD"] = prevOwnerPass;
      if (prevAdminPass === undefined) delete process.env["PLAYPAUSE_ADMIN_PASSWORD"];
      else process.env["PLAYPAUSE_ADMIN_PASSWORD"] = prevAdminPass;
    }
  });

  it("mints Google OAuth popup URL with APP_URL callback, browser-bound state cookie, and PKCE", async () => {
    process.env["APP_URL"] = "https://example-app.run.app/";
    process.env["GOOGLE_CLIENT_ID"] = "test-google-client-id";
    process.env["GOOGLE_CLIENT_SECRET"] = "test-google-client-secret";

    const res = await handleGoogleOAuthUrlRequest();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.mode).toBe("oauth_popup");
    const authUrl = new URL(data.url);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      "https://example-app.run.app/auth/callback",
    );
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("state")).toBeTruthy();

    const setCookie = res.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain(`${OAUTH_STATE_COOKIE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=None");
    expect(setCookie).not.toContain("Partitioned");
  });

  it("enforces single-use browser-bound CSRF state and strict Origin checks on OAuth routes", async () => {
    const { state, nonce } = createGoogleOAuthState();
    expect(consumeGoogleOAuthState(state, "wrong-nonce").valid).toBe(false);
    // Single-use: state was consumed even on failed nonce verification
    expect(consumeGoogleOAuthState(state, nonce).valid).toBe(false);

    const callbackRes = await handleGoogleOAuthCallback(
      new Request("https://example-app.run.app/auth/callback?code=abc&state=invalid"),
    );
    expect(callbackRes.status).toBe(400);
    const html = await callbackRes.text();
    expect(html).toContain("OAUTH_AUTH_ERROR");

    process.env["APP_URL"] = "https://example-app.run.app";
    const badOriginRes = await handleGoogleOAuthSessionExchange(
      new Request("https://example-app.run.app/api/auth/google/session", {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      }),
    );
    expect(badOriginRes.status).toBe(403);
  });

  it("serves waste-report and POST kids ticket preview in standalone mode for continuous sync", async () => {
    const token = signStandaloneToken("owner-waelyoussef", 1);
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const wasteRes = await handleMockApiRequest(
      "GET",
      "/api/inventory/waste-report",
      new Request("http://localhost:3000/api/inventory/waste-report?days=7", {
        method: "GET",
        headers: authHeaders,
      }),
    );
    expect(wasteRes.status).toBe(200);
    const wasteData = await wasteRes.json();
    expect(Array.isArray(wasteData.topWasted)).toBe(true);
    expect(Array.isArray(wasteData.variances)).toBe(true);
    expect(Array.isArray(wasteData.spikes)).toBe(true);

    const previewRes = await handleMockApiRequest(
      "POST",
      "/api/kids/tickets/preview",
      new Request("http://localhost:3000/api/kids/tickets/preview", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ durationMinutes: 60, childCount: 2 }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewData = await previewRes.json();
    expect(previewData.quote).toBeTruthy();
    expect(previewData.quote.totalMinor).toBeGreaterThan(0);
  });
});
