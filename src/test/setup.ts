import "@testing-library/jest-dom/vitest";

if (!process.env["PLAYPAUSE_OWNER_PASSWORD"]) {
  process.env["PLAYPAUSE_OWNER_PASSWORD"] = "TestPassword123";
}

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
