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

  it("retains server-issued Supabase JWT in memory even if browser session persistence is blocked", async () => {
    const fakeJwt = "headerPayloadPart.bodyPayloadPart.signaturePart";
    const mode = await applyAuthTokens({
      access_token: fakeJwt,
      refresh_token: "refresh-tok-abc",
      mode: "supabase",
    });
    expect(mode).toBe("supabase");
    expect(isStandaloneSession()).toBe(false);
    expect(await getAccessToken()).toBe(fakeJwt);
  });

  it("authenticates standalone owner by username, spaced display name, or email and sets HttpOnly session cookie", async () => {
    for (const loginVariant of ["waelyoussef.com@gmail.com", "WaelYoussef", "Wael Youssef"]) {
      const res = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: loginVariant, password: "TestPassword123" }),
        }),
      );
      expect(res.status).toBe(200);
      const payload = await res.json();
      expect(payload.mode).toBe("standalone");
      expect(payload.access_token).toMatch(/^pp1\./);
      expect(res.headers.get("Set-Cookie")).toContain("playpause_session=");
      expect(res.headers.get("Set-Cookie")).toContain("HttpOnly");
      expect(res.headers.get("Set-Cookie")).toContain("SameSite=None");
    }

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

  it("rejects removed phone OTP login endpoints cleanly", async () => {
    const sendRes = await handleMockApiRequest(
      "POST",
      "/api/auth/mobile/send",
      new Request("http://localhost:3000/api/auth/mobile/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+201012345678" }),
      }),
    );
    expect(sendRes.status).toBe(404);

    const verifyRes = await handleMockApiRequest(
      "POST",
      "/api/auth/mobile/verify",
      new Request("http://localhost:3000/api/auth/mobile/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+201012345678", code: "123456" }),
      }),
    );
    expect(verifyRes.status).toBe(404);
  });

  it("detects chained client-disconnect abort errors without suppressing real errors", async () => {
    const { isClientAbortError, consumeLastCapturedError } = await import("../lib/error-capture.js");
    const abortErr = new Error("aborted", { cause: new Error("aborted") });
    expect(isClientAbortError(abortErr)).toBe(true);
    expect(isClientAbortError(new Error("database offline"))).toBe(false);
    console.error(abortErr);
    expect(isClientAbortError(consumeLastCapturedError())).toBe(true);
  });

  it("ignores placeholder APP_URL values and includes COOP completion fallback in callback HTML", async () => {
    const { getAppUrl, renderOAuthCallbackHtml } = await import("../server/oauth.server.js");
    process.env["APP_URL"] = "MY_APP_URL";
    expect(getAppUrl()).toBe("http://localhost:3000");

    process.env["APP_URL"] = "https://ais-pre-example.run.app/";
    expect(getAppUrl()).toBe("https://ais-pre-example.run.app");

    const okHtml = renderOAuthCallbackHtml(true);
    expect(okHtml).toContain("OAUTH_AUTH_SUCCESS");
    expect(okHtml).toContain("/?oauth=google_complete");
  });

  it("ignores https:// URLs in SUPABASE_DB_URL so RPC mode is used instead of dialing port 5432", async () => {
    const { getDatabaseStatus, isPostgresConnectionString } = await import("../server/db.server.js");
    const prevDbUrl = process.env["SUPABASE_DB_URL"];
    const prevMode = process.env["PLAYPAUSE_DB_MODE"];
    const prevSbUrl = process.env["SUPABASE_URL"];
    const prevSvc = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    try {
      expect(isPostgresConnectionString("https://example.supabase.co")).toBe(false);
      expect(isPostgresConnectionString("postgresql://postgres:pass@db.example.supabase.co:5432/postgres")).toBe(true);
      expect(isPostgresConnectionString("postgres://user:pass@localhost:5432/db")).toBe(true);

      process.env["SUPABASE_DB_URL"] = "https://example.supabase.co";
      process.env["PLAYPAUSE_DB_MODE"] = "supabase";
      process.env["SUPABASE_URL"] = "https://example.supabase.co";
      process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_test";

      const status = getDatabaseStatus();
      expect(status.hasDirectUrl).toBe(false);
      expect(status.mode).toBe("rpc");
      expect(status.configured).toBe(true);
    } finally {
      if (prevDbUrl === undefined) delete process.env["SUPABASE_DB_URL"];
      else process.env["SUPABASE_DB_URL"] = prevDbUrl;
      if (prevMode === undefined) delete process.env["PLAYPAUSE_DB_MODE"];
      else process.env["PLAYPAUSE_DB_MODE"] = prevMode;
      if (prevSbUrl === undefined) delete process.env["SUPABASE_URL"];
      else process.env["SUPABASE_URL"] = prevSbUrl;
      if (prevSvc === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
      else process.env["SUPABASE_SERVICE_ROLE_KEY"] = prevSvc;
    }
  });
});
