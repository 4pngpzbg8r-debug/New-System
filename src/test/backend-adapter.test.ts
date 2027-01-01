import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
const mockIsConfigured = vi.fn(() => true);

vi.mock("@/integrations/supabase/client", () => ({
  configureSupabaseClient: vi.fn(() => false),
  isSupabaseClientConfigured: () => mockIsConfigured(),
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

import {
  dedupeRequest,
  getOAuthRedirectUrl,
  invokeDrSolly,
  parseEdgeFunctionError,
  shouldFallbackToSecondary,
  withBackendFallback,
} from "../client/backendAdapter.js";

describe("backendAdapter (single Supabase server)", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsConfigured.mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses Supabase Edge Function dr-solly first and skips secondary fallback on success", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mockInvoke.mockResolvedValueOnce({ data: { reply: "أهلاً من Supabase" }, error: null });

    const res = await invokeDrSolly({
      body: { prompt: "ازيك؟" },
      fallbackPath: "/api/public/ai/chat",
      fallbackErrorMessage: "خطأ",
      allowSecondaryFallback: true,
    });

    expect(res.ok).toBe(true);
    expect(res.provider).toBe("supabase");
    expect(res.data?.reply).toBe("أهلاً من Supabase");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("retries via same-origin Supabase-backed server route when dr-solly hits failure or 404 not-found error", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: {
        context: new Response(
          JSON.stringify({ error: "NOT_FOUND", message: "Requested function was not found" }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ reply: "رد احتياطي من الخادم" }, { status: 200 }),
    );

    const res = await invokeDrSolly({
      body: { prompt: "مبيعات اليوم؟" },
      fallbackPath: "/api/public/ai/chat",
      fallbackPayload: { message: "مبيعات اليوم؟", speak: false },
      fallbackErrorMessage: "دكترة غير متاح لحظياً",
      allowSecondaryFallback: true,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.provider).toBe("supabase");
    expect(res.data?.reply).toBe("رد احتياطي من الخادم");
  });

  it("normalizes Requested function was not found and 404 Edge errors into friendly user messages", async () => {
    const parsedFromContext = await parseEdgeFunctionError(
      {
        context: new Response(
          JSON.stringify({ code: "NOT_FOUND", message: "Requested function was not found" }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
      },
      "دكترة غير متاح لحظياً، بس كل شاشات النظام شغالة تمام.",
    );
    expect(parsedFromContext.message).toBe(
      "دكترة غير متاح لحظياً، بس كل شاشات النظام شغالة تمام.",
    );

    const parsedFromMessage = await parseEdgeFunctionError(
      new Error("Requested function was not found"),
      "دكترة غير متاح لحظياً",
    );
    expect(parsedFromMessage.message).toBe("دكترة غير متاح لحظياً");
  });

  it("fails gracefully without blocking when both Edge and same-origin fallback fail", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: new Error("Failed to send a request to the Edge Function"),
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ error: "quota_exceeded", message: "Billing required" }, { status: 503 }),
    );

    const res = await invokeDrSolly({
      body: { prompt: "اختبار" },
      fallbackPath: "/api/public/ai/chat",
      fallbackErrorMessage: "تعذر الاتصال بـ دكترة حالياً.",
      allowSecondaryFallback: true,
    });

    expect(res.ok).toBe(false);
    expect(res.provider).toBe("none");
    expect(res.isMissingKey).toBe(false);
    expect(res.errorMessage).toBe("Billing required");
  });

  it("does not mask missing GEMINI_API_KEY reported by dr-solly Edge Function", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: {
        context: new Response(
          JSON.stringify({
            error: "missing_gemini_api_key",
            missingKey: true,
            message: "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase.",
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      },
    });

    const res = await invokeDrSolly({
      body: { prompt: "اختبار" },
      fallbackPath: "/api/public/ai/chat",
      fallbackErrorMessage: "خطأ",
      allowSecondaryFallback: true,
    });

    expect(res.ok).toBe(false);
    expect(res.isMissingKey).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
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
