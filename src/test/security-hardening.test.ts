import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApiRequest } from "@/server/api/router.server";
import { isMockBackendAllowed } from "@/server/db.server";
import { isClientAbortError, consumeLastCapturedError } from "@/lib/error-capture";

afterEach(() => vi.unstubAllEnvs());

describe("security hardening", () => {
  it("refuses the mock backend in production when the database is not configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PLAYPAUSE_ALLOW_MOCK", "");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_DB_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(isMockBackendAllowed()).toBe(false);
    const res = await handleApiRequest(
      new Request("http://localhost/api/public/auth/login", { method: "POST" }),
      {},
    );
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("backend_not_configured");
  });

  it("fails closed when NODE_ENV is unknown and allows the mock only in dev/test or by explicit opt-in", () => {
    vi.stubEnv("NODE_ENV", "");
    vi.stubEnv("PLAYPAUSE_ALLOW_MOCK", "");
    expect(isMockBackendAllowed()).toBe(false);
    vi.stubEnv("PLAYPAUSE_ALLOW_MOCK", "1");
    expect(isMockBackendAllowed()).toBe(true);
    vi.stubEnv("PLAYPAUSE_ALLOW_MOCK", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(isMockBackendAllowed()).toBe(true);
  });

  it("detects chained client-disconnect abort errors without suppressing real errors", () => {
    const abortErr = new Error("aborted", { cause: new Error("aborted") });
    const resetErr = Object.assign(new Error("read error"), { code: "ECONNRESET" });
    const realErr = new Error("database connection refused");

    expect(isClientAbortError(abortErr)).toBe(true);
    expect(isClientAbortError(resetErr)).toBe(true);
    expect(isClientAbortError(realErr)).toBe(false);
    expect(isClientAbortError(null)).toBe(false);

    console.error(abortErr);
    expect(isClientAbortError(consumeLastCapturedError())).toBe(true);
  });
});
