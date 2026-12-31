import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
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

import { PlayPauseAiWidget } from "../client/components/PlayPauseAiWidget.js";

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function flushPromises(ticks = 5) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("PlayPauseAiWidget (Supabase Edge Function dr-solly)", () => {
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
    container.remove();
  });

  it("hides the missing GEMINI_API_KEY warning banner when dr-solly reports configured", async () => {
    mockInvoke.mockResolvedValueOnce({ data: { configured: true, missingKey: false }, error: null });

    await act(async () => {
      root.render(
        React.createElement(PlayPauseAiWidget, {
          lang: "ar",
          context: { userName: "Wael", userRole: "management" },
        }),
      );
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد Dr.Solly الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("dr-solly", { body: { action: "status" } });
    expect(container.textContent).not.toContain("GEMINI_API_KEY غير مضبوط في Secrets");
  });

  it("hides the missing GEMINI_API_KEY warning banner on generic network/deploy errors", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: new Error("Failed to send a request to the Edge Function"),
    });

    await act(async () => {
      root.render(React.createElement(PlayPauseAiWidget, { lang: "ar" }));
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد Dr.Solly الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("dr-solly", { body: { action: "status" } });
    expect(container.textContent).not.toContain("GEMINI_API_KEY غير مضبوط في Secrets");
  });

  it("shows the missing GEMINI_API_KEY warning banner only when dr-solly reports missing key", async () => {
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
      'button[aria-label="فتح مساعد Dr.Solly الصوتي"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fab.click();
    });
    await flushPromises();

    expect(container.textContent).toContain("GEMINI_API_KEY غير مضبوط في Secrets");
  });

  it("sends chat prompts to supabase.functions.invoke('dr-solly') and renders the reply", async () => {
    mockInvoke
      .mockResolvedValueOnce({ data: { configured: true, missingKey: false }, error: null })
      .mockResolvedValueOnce({ data: { reply: "أهلاً يا باشا! كله تمام." }, error: null });

    await act(async () => {
      root.render(
        React.createElement(PlayPauseAiWidget, {
          lang: "ar",
          context: { userName: "Wael", userRole: "management", currentPage: "dashboard" },
        }),
      );
    });

    const fab = container.querySelector(
      'button[aria-label="فتح مساعد Dr.Solly الصوتي"]',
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

    expect(container.textContent).toContain("أهلاً يا باشا! كله تمام.");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "dr-solly", {
      body: {
        prompt: "إيه الأخبار النهاردة؟",
        history: [],
        context: {
          lang: "ar",
          assistantName: "Dr.Solly",
          userName: "Wael",
          userRole: "management",
          currentPage: "dashboard",
        },
      },
    });
    expect(container.textContent).not.toContain("GEMINI_API_KEY غير مضبوط في Secrets");
  });
});
