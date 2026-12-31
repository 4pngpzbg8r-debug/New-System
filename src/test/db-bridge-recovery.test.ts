import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("Supabase RPC env loader and pp_exec_sql recovery", () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "playpause-env-test-"));
    const { resetEnvLoaderStateForTests } = await import("../server/env-loader.server");
    const { resetSupabaseAdminCache } = await import("../server/supabase.server");
    const { resetSupabaseServerClientCache } = await import("../integrations/supabase/client.server");
    resetEnvLoaderStateForTests();
    resetSupabaseAdminCache();
    resetSupabaseServerClientCache();
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    const { resetEnvLoaderStateForTests } = await import("../server/env-loader.server");
    const { resetSupabaseAdminCache } = await import("../server/supabase.server");
    const { resetSupabaseServerClientCache } = await import("../integrations/supabase/client.server");
    resetEnvLoaderStateForTests();
    resetSupabaseAdminCache();
    resetSupabaseServerClientCache();
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("sanitizes URLs to hostnames without leaking paths or secrets", async () => {
    const { getSanitizedHost } = await import("../server/env-loader.server");
    expect(getSanitizedHost("https://user:secret@demo.supabase.co/rest/v1?apikey=abc")).toBe(
      "demo.supabase.co",
    );
    expect(getSanitizedHost("not-a-url")).toBe("invalid-url");
    expect(getSanitizedHost(undefined)).toBe("unknown-host");
  });

  it("classifies pp_exec_sql probe responses including non-404 PGRST202 and invalid keys", async () => {
    const { probeSupabaseRpc } = await import("../server/env-loader.server");

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify([{ ok: 1 }]), { status: 200 }),
    ) as typeof fetch;
    expect(await probeSupabaseRpc("https://good.supabase.co", "sb_secret_test")).toBe("ok");

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Invalid API key" }), { status: 401 }),
    ) as typeof fetch;
    expect(await probeSupabaseRpc("https://badkey.supabase.co", "sb_secret_bad")).toBe("invalid_key");

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "PGRST202", message: "Could not find the function public.pp_exec_sql" }),
        { status: 400 },
      ),
    ) as typeof fetch;
    expect(await probeSupabaseRpc("https://noschema.supabase.co", "sb_secret_test")).toBe("no_schema");

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response("Bad Gateway", { status: 502 }),
    ) as typeof fetch;
    expect(await probeSupabaseRpc("https://flaky.supabase.co", "sb_secret_test")).toBe("unreachable");
  });

  it("deduplicates concurrent cold-start env checks and falls back to healthy .env", async () => {
    const { ensureLocalEnvLoaded } = await import("../server/env-loader.server");
    writeFileSync(
      join(tempDir, ".env"),
      [
        "SUPABASE_URL=https://good.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY=sb_secret_good",
        "PLAYPAUSE_DB_MODE=rpc",
      ].join("\n"),
      "utf8",
    );
    process.chdir(tempDir);
    process.env["SUPABASE_URL"] = "https://wrong.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_wrong";

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("wrong.supabase.co")) {
        return new Response(
          JSON.stringify({ code: "PGRST202", message: "Could not find the function public.pp_exec_sql" }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify([{ ok: 1 }]), { status: 200 });
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    await Promise.all([ensureLocalEnvLoaded(), ensureLocalEnvLoaded()]);

    expect(process.env["SUPABASE_URL"]).toBe("https://good.supabase.co");
    expect(process.env["SUPABASE_SERVICE_ROLE_KEY"]).toBe("sb_secret_good");
    expect(process.env["PLAYPAUSE_DB_MODE"]).toBe("rpc");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("surfaces sanitized host and migration hint when pp_exec_sql is missing and no fallback exists", async () => {
    const { rows } = await import("../server/db.server");
    process.chdir(tempDir); // No .env file here.
    process.env["SUPABASE_URL"] = "https://uninitialized.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_only_test";
    process.env["PLAYPAUSE_DB_MODE"] = "rpc";

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: "PGRST202",
          message: "Could not find the function public.pp_exec_sql(query) in the schema cache",
        }),
        { status: 404, headers: { "content-type": "application/json" } },
      ),
    ) as typeof fetch;

    await expect(rows("SELECT 1 AS ok")).rejects.toMatchObject({
      status: 503,
      code: "database_unavailable",
      message: expect.stringContaining("uninitialized.supabase.co"),
    });
    await expect(rows("SELECT 1 AS ok")).rejects.toMatchObject({
      message: expect.stringContaining("0004_pp_exec_sql_server_bridge.sql"),
    });
  });

  it("recovers inside db bridge when PGRST202 hits at runtime and .env is healthy", async () => {
    const { rows } = await import("../server/db.server");
    writeFileSync(
      join(tempDir, ".env"),
      [
        "SUPABASE_URL=https://recovered.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY=sb_secret_recovered",
        "PLAYPAUSE_DB_MODE=rpc",
      ].join("\n"),
      "utf8",
    );
    process.chdir(tempDir);
    process.env["SUPABASE_URL"] = "https://stale.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_stale";
    process.env["PLAYPAUSE_DB_MODE"] = "rpc";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("stale.supabase.co")) {
        return new Response(
          JSON.stringify({
            code: "PGRST202",
            message: "Could not find the function public.pp_exec_sql",
          }),
          { status: 404, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([{ ok: 1 }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const result = await rows<{ ok: number }>("SELECT 1 AS ok");
    expect(result).toEqual([{ ok: 1 }]);
    expect(process.env["SUPABASE_URL"]).toBe("https://recovered.supabase.co");
  });
});
