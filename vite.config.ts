// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const SUPABASE_BUNDLE_KEYS = new Set([
  "SUPABASE_URL",
  "SUPABASE_PROJECT_ID",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_JWKS_URL",
  "SUPABASE_DB_URL",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
]);

try {
  const envFile = resolve(process.cwd(), ".env");
  if (existsSync(envFile)) {
    const parsed = parseEnv(readFileSync(envFile, "utf8"));
    const runtimeHasCompleteSupabase = Boolean(
      process.env["SUPABASE_URL"]?.trim() &&
        (process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() ||
          process.env["SUPABASE_SECRET_KEY"]?.trim()),
    );
    const fileHasCompleteSupabase = Boolean(
      parsed["SUPABASE_URL"]?.trim() &&
        (parsed["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || parsed["SUPABASE_SECRET_KEY"]?.trim()),
    );
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      if (SUPABASE_BUNDLE_KEYS.has(key)) {
        // Platform Secrets win when complete; otherwise apply .env's complete Supabase bundle atomically
        // so partial sandbox env vars (e.g. URL without service key) never mix across projects.
        if (!runtimeHasCompleteSupabase && (fileHasCompleteSupabase || !process.env[key]?.trim())) {
          process.env[key] = value;
        }
      } else if (!process.env[key]?.trim()) {
        process.env[key] = value;
      }
    }
  }
} catch {
  // Ignore missing or unreadable .env files.
}

export default defineConfig({
  nitro: {
    preset: "node-server",
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    server: { entry: "server" },
    // Single UI route SPA: keep `/` bundled directly instead of wrapping it in <Lazy> split-chunk imports
    // that can fail during hydration/rebuilds ("Importing a module script failed").
    router: {
      codeSplittingOptions: {
        splitBehavior: () => [],
      },
    },
  },
  vite: {
    build: {
      sourcemap: false,
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
  },
});
