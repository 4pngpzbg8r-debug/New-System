import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import React from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { App } from "@/client/App";
import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("hydrates initial SSR markup without mismatch warnings", async () => {
    const html = renderToString(React.createElement(App));
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ user: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const root = hydrateRoot(container, React.createElement(App));
    await new Promise((r) => setTimeout(r, 80));

    const messages = [
      ...errSpy.mock.calls.map((c) => c.map(String).join(" ")),
      ...warnSpy.mock.calls.map((c) => c.map(String).join(" ")),
    ];

    root.unmount();
    container.remove();
    errSpy.mockRestore();
    warnSpy.mockRestore();
    fetchSpy.mockRestore();

    expect(messages.filter((m) => /hydrat|mismatch|didn't match/i.test(m))).toEqual([]);
  });
});
