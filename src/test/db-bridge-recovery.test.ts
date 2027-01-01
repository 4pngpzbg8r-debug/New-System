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

  it("includes canonical Supabase project ref hint when a mismatched project returns PGRST202", async () => {
    const { rows } = await import("../server/db.server");
    process.chdir(tempDir); // No .env file here — simulates published runtime secrets mismatch.
    process.env["SUPABASE_URL"] = "https://other-project.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_wrong_project";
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
      message: expect.stringContaining("brkodpiammcjwqsmfmuf.supabase.co"),
    });
  });

  it("supports SUPABASE_SECRET_KEY as an alias for SUPABASE_SERVICE_ROLE_KEY", async () => {
    const { getSupabaseServiceRoleKey, isSupabaseConfigured } = await import(
      "../server/supabase.server"
    );
    const { getDatabaseStatus } = await import("../server/db.server");
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    process.env["SUPABASE_URL"] = "https://brkodpiammcjwqsmfmuf.supabase.co";
    process.env["SUPABASE_SECRET_KEY"] = "sb_secret_alias_test";
    process.env["PLAYPAUSE_DB_MODE"] = "rpc";

    expect(getSupabaseServiceRoleKey()).toBe("sb_secret_alias_test");
    expect(isSupabaseConfigured()).toBe(true);
    expect(getDatabaseStatus()).toMatchObject({
      configured: true,
      mode: "rpc",
      hasServiceKey: true,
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

  it("loads consolidated idempotent Supabase SQL containing pp_exec_sql and authoritative user_roles", async () => {
    const { loadConsolidatedMigrationSql } = await import("../server/schema-init.server");
    const sqlText = await loadConsolidatedMigrationSql();
    expect(sqlText.toLowerCase()).toContain("create or replace function public.pp_exec_sql");
    expect(sqlText.toLowerCase()).toContain("revoke all on function public.pp_exec_sql");
    expect(sqlText.toLowerCase()).toContain("create table if not exists public.app_users");
    expect(sqlText.toLowerCase()).toContain("create table if not exists public.user_roles");
    expect(sqlText.toLowerCase()).toContain("create or replace function public.pp_is_active_user");
    expect(sqlText.toLowerCase()).toContain("create or replace function public.pp_has_any_role");
  });

  it("falls back to HTTPS RPC bridge when direct postgres connection fails with CONNECT_TIMEOUT", async () => {
    vi.resetModules();
    const timeoutErr = Object.assign(new Error("connect CONNECT_TIMEOUT"), {
      code: "CONNECT_TIMEOUT",
    });
    const fakeSql = Object.assign(
      () => {
        throw timeoutErr;
      },
      {
        unsafe: vi.fn(async () => {
          throw timeoutErr;
        }),
        begin: vi.fn(async () => {
          throw timeoutErr;
        }),
      },
    );
    vi.doMock("postgres", () => ({
      default: vi.fn(() => fakeSql),
    }));

    try {
      process.env["SUPABASE_DB_URL"] = "postgresql://postgres:pass@db.example.supabase.co:5432/postgres";
      process.env["PLAYPAUSE_DB_MODE"] = "direct";
      process.env["SUPABASE_URL"] = "https://fallback.supabase.co";
      process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_fallback";

      globalThis.fetch = vi.fn(async () =>
        new Response(JSON.stringify([{ ok: 1 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ) as typeof fetch;

      const db = await import("../server/db.server");
      const queryResult = await db.rows<{ ok: number }>("SELECT 1 AS ok");
      expect(queryResult).toEqual([{ ok: 1 }]);

      const txResult = await db.withTransaction(async (tx) => tx.first<{ ok: number }>("SELECT 1 AS ok"));
      expect(txResult).toEqual({ ok: 1 });
    } finally {
      vi.doUnmock("postgres");
      vi.resetModules();
      delete (globalThis as Record<string, unknown>).__playpauseSql;
      delete (globalThis as Record<string, unknown>).__playpauseDirectFallbackWarned;
    }
  });

  it("prefers local .env matching supabase/config.toml over a stale different runtime project", async () => {
    const { mkdirSync } = await import("node:fs");
    const { ensureLocalEnvLoaded } = await import("../server/env-loader.server");
    mkdirSync(join(tempDir, "supabase"), { recursive: true });
    writeFileSync(join(tempDir, "supabase", "config.toml"), 'project_id = "canonref"\n', "utf8");
    writeFileSync(
      join(tempDir, ".env"),
      [
        "SUPABASE_URL=https://canonref.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY=sb_secret_canon",
        "PLAYPAUSE_DB_MODE=rpc",
      ].join("\n"),
      "utf8",
    );
    process.chdir(tempDir);
    process.env["SUPABASE_URL"] = "https://stale-other.lovable.cloud";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_stale";

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("canonref.supabase.co");
      return new Response(JSON.stringify([{ ok: 1 }]), { status: 200 });
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    await ensureLocalEnvLoaded();

    expect(process.env["SUPABASE_URL"]).toBe("https://canonref.supabase.co");
    expect(process.env["SUPABASE_SERVICE_ROLE_KEY"]).toBe("sb_secret_canon");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("recovers a stale publishable key from .env even when URL and service key match", async () => {
    const { ensureLocalEnvLoaded } = await import("../server/env-loader.server");
    writeFileSync(
      join(tempDir, ".env"),
      [
        "SUPABASE_URL=https://same.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY=sb_secret_same",
        "SUPABASE_PUBLISHABLE_KEY=sb_publishable_good",
        "VITE_SUPABASE_URL=https://same.supabase.co",
        "VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_good",
        "PLAYPAUSE_DB_MODE=rpc",
      ].join("\n"),
      "utf8",
    );
    process.chdir(tempDir);
    process.env["SUPABASE_URL"] = "https://same.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_same";
    process.env["SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_stale";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_stale";

    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const apiKey = new Headers(init?.headers).get("apikey");
      if (apiKey === "sb_publishable_stale") {
        return new Response(JSON.stringify({ message: "Invalid API key" }), { status: 401 });
      }
      return new Response(JSON.stringify({ external: {} }), { status: 200 });
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    await ensureLocalEnvLoaded();

    expect(process.env["SUPABASE_PUBLISHABLE_KEY"]).toBe("sb_publishable_good");
    expect(process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]).toBe("sb_publishable_good");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
