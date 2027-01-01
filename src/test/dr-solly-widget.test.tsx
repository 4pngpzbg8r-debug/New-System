import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
const mockIsConfigured = vi.fn(() => true);

vi.mock("@/integrations/supabase/client", () => ({
  configureSupabaseClient: vi.fn(() => false),
  isSupabaseClientConfigured: () => mockIsConfigured(),
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    },
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

import { PlayPauseAiWidget } from "../client/components/PlayPauseAiWidget.js";

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function flushPromises(ticks = 12) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("PlayPauseAiWidget (Daktara · دكترة)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsConfigured.mockReturnValue(true);
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.restoreAllMocks();
    container.remove();
  });

  it("renders Daktara / دكترة branding, voice selector, and hides missing-key warning when OS AI preferences report configured", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json(
        { configured: true, assistantName: "Daktara", assistantNameAr: "دكترة", voiceProfile: "male" },
        { status: 200 },
      ),
    );

    await act(async () => {
      root.render(
        React.createElement(PlayPauseAiWidget, {
          lang: "ar",
          context: { userName: "Wael", userRole: "management", currentPage: "cafe" },
        }),
      );
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد دكترة الصوتي"]',
    ) as HTMLButtonElement;
    expect(fab).toBeTruthy();

    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/public/ai/preferences",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(container.textContent).toContain("دكترة");
    expect(container.textContent).toContain("Daktara");
    expect(container.textContent).toContain("صوت رجالي");
    expect(container.textContent).toContain("صوت نسائي");
    expect(container.textContent).not.toContain("Dr.Solly");
    expect(container.textContent).not.toContain("Daktora");
    expect(container.textContent).not.toContain("دكتورة");
    expect(container.textContent).not.toContain("GEMINI_API_KEY غير مضبوط");
  });

  it("hides the missing GEMINI_API_KEY warning banner on generic Edge network/404 errors", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: new Error("Requested function was not found"),
    });

    await act(async () => {
      root.render(React.createElement(PlayPauseAiWidget, { lang: "ar" }));
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد دكترة الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("dr-solly", { body: { action: "status" } });
    expect(container.textContent).not.toContain("GEMINI_API_KEY غير مضبوط");
  });

  it("shows the missing GEMINI_API_KEY warning banner only when dr-solly reports missingKey: true", async () => {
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

    await act(async () => {
      root.render(React.createElement(PlayPauseAiWidget, { lang: "ar" }));
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد دكترة الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(container.textContent).toContain("GEMINI_API_KEY غير مضبوط");
  });

  it("uses unified OS /api/public/ai/chat + /api/public/ai/confirm with live tool confirmation and server WAV audio", async () => {
    const mockPlay = vi.fn(async () => {});
    const OriginalAudio = globalThis.Audio;
    class MockAudio {
      playbackRate = 1;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = mockPlay;
      pause = vi.fn();
    }
    vi.stubGlobal("Audio", MockAudio);
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:daktara-wav");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const onActionExecuted = vi.fn();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      // 1. GET /api/public/ai/preferences
      .mockResolvedValueOnce(Response.json({ configured: true }, { status: 200 }))
      // 2. POST /api/public/ai/chat
      .mockResolvedValueOnce(
        Response.json(
          {
            reply: "من عيوني يا ريس! عايزني أعدل سعر اللاتيه لـ 85 جنيه؟ أكدلي وأنا أنفذ حالاً.",
            audioBase64: btoa("RIFFMOCKWAV"),
            audioMimeType: "audio/wav",
            status: "awaiting_confirmation",
            toolResults: [
              {
                name: "update_product_price",
                status: "awaiting_confirmation",
                summary: "جاهز لتعديل سعر لاتيه إلى 85 ج.م",
              },
            ],
            pendingConfirmation: {
              token: "confirm-tok-123",
              toolName: "update_product_price",
              titleAr: "تأكيد تعديل السعر",
              titleEn: "Confirm Price Update",
              descriptionAr: "تعديل سعر لاتيه إلى 85 ج.م",
              descriptionEn: "Update Latte price to 85 EGP",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
          { status: 200 },
        ),
      )
      // 3. POST /api/public/ai/confirm
      .mockResolvedValueOnce(
        Response.json(
          {
            reply: "تممناها يا ريس! سعر اللاتيه اتحدث لـ 85 جنيه.",
            status: "executed",
          },
          { status: 200 },
        ),
      )
      // 4. POST /api/public/ai/tts for confirmation reply
      .mockResolvedValueOnce(Response.json({ audioBase64: null }, { status: 200 }));

    mockInvoke.mockResolvedValue({ data: null, error: new Error("Not found") });

    try {
      await act(async () => {
        root.render(
          React.createElement(PlayPauseAiWidget, {
            lang: "ar",
            context: { userName: "Wael", userRole: "management", currentPage: "cafe" },
            onActionExecuted,
          }),
        );
      });

      const fab = container.querySelector(
        'button[aria-label="فتح مساعد دكترة الصوتي"]',
      ) as HTMLButtonElement;
      await act(async () => {
        fab.click();
      });
      await flushPromises();

      const input = container.querySelector("input.pp-drsolly-input") as HTMLInputElement;
      await act(async () => {
        setNativeValue(input, "غيّر سعر اللاتيه لـ 85 جنيه");
      });

      const form = container.querySelector("form.pp-drsolly-input-bar") as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2), { timeout: 3000 });
      await flushPromises();

      expect(fetchSpy).toHaveBeenNthCalledWith(
        2,
        "/api/public/ai/chat",
        expect.objectContaining({
          method: "POST",
          credentials: "include",
        }),
      );
      expect(container.textContent).toContain("من عيوني يا ريس");
      expect(container.textContent).toContain("تأكيد تعديل السعر");
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(mockPlay).toHaveBeenCalledTimes(1);

      const confirmBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("تأكيد التنفيذ"),
      ) as HTMLButtonElement;
      expect(confirmBtn).toBeTruthy();

      await act(async () => {
        confirmBtn.click();
      });
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(4), { timeout: 3000 });
      await flushPromises();

      expect(fetchSpy).toHaveBeenNthCalledWith(
        3,
        "/api/public/ai/confirm",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ token: "confirm-tok-123", decision: "confirm" }),
        }),
      );
      expect(onActionExecuted).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("تممناها يا ريس!");
    } finally {
      vi.stubGlobal("Audio", OriginalAudio);
    }
  });

  it("falls back to dr-solly Edge Function cleanly when no OS role session is active", async () => {
    mockInvoke
      .mockResolvedValueOnce({ data: { configured: true, missingKey: false }, error: null })
      .mockResolvedValueOnce({ data: { reply: "أهلاً يا ريس! كله تمام." }, error: null });

    await act(async () => {
      root.render(
        React.createElement(PlayPauseAiWidget, {
          lang: "ar",
          context: { userName: "Wael", currentPage: "dashboard" },
        }),
      );
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد دكترة الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    const input = container.querySelector("input.pp-drsolly-input") as HTMLInputElement;
    await act(async () => {
      setNativeValue(input, "إيه الأخبار النهاردة؟");
    });

    const form = container.querySelector("form.pp-drsolly-input-bar") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(container.textContent).toContain("أهلاً يا ريس! كله تمام.");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "dr-solly", {
      body: {
        prompt: "إيه الأخبار النهاردة؟",
        history: [],
        speak: true,
        voiceProfile: "male",
        context: {
          lang: "ar",
          assistantName: "Daktara",
          assistantNameAr: "دكترة",
          voiceProfile: "male",
          userName: "Wael",
          currentPage: "dashboard",
        },
      },
    });
  });
});
