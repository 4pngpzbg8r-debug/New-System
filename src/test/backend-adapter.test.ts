import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  configureSupabaseClient: vi.fn(() => false),
  isSupabaseClientConfigured: () => true,
}));

import {
  dedupeRequest,
  getOAuthRedirectUrl,
  shouldFallbackToSecondary,
  withBackendFallback,
} from "../client/backendAdapter.js";

describe("backendAdapter (single Supabase server)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("aligns OAuth redirect URL to window.location.origin", () => {
    const redirect = getOAuthRedirectUrl();
    expect(redirect).toBe(window.location.origin);
  });

  it("classifies quota/billing/network failures for fallback and coalesces concurrent calls", async () => {
    expect(shouldFallbackToSecondary(new Error("quota exceeded"), 429)).toBe(true);
    expect(shouldFallbackToSecondary(new Error("billing disabled"), 503)).toBe(true);
    expect(shouldFallbackToSecondary(new Error("invalid credentials"), 401)).toBe(false);

    let runs = 0;
    const [a, b] = await Promise.all([
      dedupeRequest("same-key", async () => {
        runs += 1;
        await Promise.resolve();
        return "ok";
      }),
      dedupeRequest("same-key", async () => {
        runs += 1;
        return "second";
      }),
    ]);
    expect(runs).toBe(1);
    expect(a).toBe("ok");
    expect(b).toBe("ok");

    const out = await withBackendFallback({
      labelAr: "اختبار",
      primary: async () => {
        throw new Error("network timeout");
      },
      fallback: async () => "backup",
    });
    expect(out).toEqual({ data: "backup", provider: "supabase" });
  });
});
