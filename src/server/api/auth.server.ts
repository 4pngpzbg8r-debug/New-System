import { z } from "zod";
import { withTransaction } from "../db.server";
import { readJson, requireUser, resolveAuthorizedAppUser, writeAudit } from "../http.server";
import { getSupabasePublishableKey, getSupabaseUrl } from "../supabase.server";
import type { ApiRoute } from "./router.server";

const credentials = z
  .object({
    displayName: z.string().trim().min(1).max(191).optional(),
    password: z.string().min(12).max(128).optional(),
    currentPassword: z.string().min(1).max(128).optional(),
  })
  .strict()
  .refine((input) => input.displayName !== undefined || input.password !== undefined);

const usernameRule = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/);
const loginSchema = z
  .object({ login: z.string().trim().min(1).max(191), password: z.string().min(1).max(128) })
  .strict();
const unlockSchema = z.object({ password: z.string().min(1).max(128) }).strict();
const ownerSchema = z
  .object({
    username: usernameRule,
    displayName: z.string().trim().min(1).max(191),
    password: z.string().min(8).max(128),
  })
  .strict();
export const syntheticEmail = (username: string) => `${username.toLowerCase()}@users.playpause.app`;

const unlockAttempts = new Map<string, { count: number; expires: number }>();
const UNLOCK_WINDOW_MS = 5 * 60_000;
const UNLOCK_MAX_ATTEMPTS = 10;

function checkUnlockRateLimit(actorId: string): boolean {
  const now = Date.now();
  for (const [k, v] of unlockAttempts) {
    if (v.expires <= now) unlockAttempts.delete(k);
  }
  const win = unlockAttempts.get(actorId) || { count: 0, expires: now + UNLOCK_WINDOW_MS };
  unlockAttempts.set(actorId, win);
  win.count += 1;
  return win.count <= UNLOCK_MAX_ATTEMPTS;
}

function publicAuthClient() {
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) {
    throw Object.assign(
      new Error("Authentication service is not configured on this server."),
      { status: 503, code: "auth_not_configured" },
    );
  }
  return Promise.all([import("@supabase/supabase-js"), import("../supabase.server")]).then(
    ([{ createClient }, { createOpaqueKeyFetch }]) =>
      createClient(url, key, {
        global: { fetch: createOpaqueKeyFetch(key) },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
  );
}

function publicSupabaseRuntimeConfig(): { url: string; publishableKey: string } | undefined {
  const url = getSupabaseUrl();
  const publishableKey = getSupabasePublishableKey();
  if (!url || !publishableKey) return undefined;
  return { url, publishableKey };
}

export const routes: ApiRoute[] = [
  {
    method: "GET",
    pattern: "/api/auth/google/url",
    handler: async () => {
      const { handleGoogleOAuthUrlRequest } = await import("../oauth.server");
      return handleGoogleOAuthUrlRequest();
    },
  },
  {
    method: "POST",
    pattern: "/api/auth/google/session",
    handler: async ({ request }) => {
      const { handleGoogleOAuthSessionExchange } = await import("../oauth.server");
      return handleGoogleOAuthSessionExchange(request);
    },
  },
  {
    method: "POST",
    pattern: "/api/auth/login",
    handler: async ({ request }) => {
      // Username, display name, or email + password sign-in. The lookup stays
      // on the server so internal account emails are never exposed to anonymous callers.
      const parsed = loginSchema.safeParse(await readJson(request));
      const denied = () =>
        Response.json(
          { error: "invalid_credentials", message: "Incorrect username or password." },
          { status: 401 },
        );
      if (!parsed.success) return denied();
      const { login, password } = parsed.data;
      const normalized = login.trim().toLowerCase();
      const compact = normalized.replace(/\s+/g, "");
      const { first, rows } = await import("../db.server");

      const candidateEmails: string[] = [];
      const addCandidate = (value: string | null | undefined) => {
        const clean = String(value || "")
          .trim()
          .toLowerCase();
        if (clean && !candidateEmails.includes(clean)) candidateEmails.push(clean);
      };

      const matches = await rows<{ email: string | null }>(
        "SELECT email FROM app_users WHERE active = TRUE AND (" +
          "lower(username) = ? OR lower(username) = ? OR lower(email) = ? OR lower(display_name) = ? OR lower(replace(display_name, ' ', '')) = ?" +
          ") ORDER BY is_owner DESC",
        [normalized, compact, normalized, normalized, compact],
      );
      for (const row of matches) {
        if (row.email) addCandidate(row.email);
      }

      // If the user typed their linked contact/Google email (stored in owner auth
      // metadata while app_users uses a synthetic login email), resolve it too.
      if (normalized.includes("@")) {
        const owner = await first<{ id: string; email: string | null }>(
          "SELECT id, email FROM app_users WHERE active = TRUE AND is_owner = TRUE LIMIT 1",
        );
        if (owner?.id && owner.email) {
          try {
            const { getSupabaseAdmin } = await import("../supabase.server");
            const ownerAuth = await getSupabaseAdmin().auth.admin.getUserById(owner.id);
            const meta = ownerAuth.data?.user?.user_metadata as Record<string, unknown> | undefined;
            const linked = [meta?.["full_name"], meta?.["email"], meta?.["google_email"]]
              .map((v) => String(v || "").trim().toLowerCase())
              .filter(Boolean);
            if (linked.includes(normalized)) addCandidate(owner.email);
          } catch {
            /* ignore metadata lookup errors */
          }
        }
        addCandidate(normalized);
      }

      if (candidateEmails.length === 0) return denied();

      const client = await publicAuthClient();
      let transientError: { status: number; code: string; message: string } | null = null;
      for (const email of candidateEmails) {
        try {
          const { data, error } = await client.auth.signInWithPassword({ email, password });
          if (!error && data.session) {
            return Response.json({
              access_token: data.session.access_token,
              refresh_token: data.session.refresh_token,
              mode: "supabase",
            });
          }
          const errStatus = Number((error as { status?: number } | null)?.status || 0);
          if (errStatus === 429) {
            return Response.json(
              {
                error: "auth_rate_limited",
                message: "Too many sign-in attempts. Please wait a minute and try again.",
              },
              { status: 429 },
            );
          }
          if (errStatus >= 500) {
            transientError = {
              status: 503,
              code: "auth_unavailable",
              message: "Authentication service is temporarily unavailable. Please retry.",
            };
          }
        } catch (err) {
          console.warn("[playpause-auth] login upstream error:", err);
          transientError = {
            status: 503,
            code: "auth_unavailable",
            message: "Authentication service is temporarily unavailable. Please retry.",
          };
        }
      }
      if (transientError) {
        return Response.json(
          { error: transientError.code, message: transientError.message },
          { status: transientError.status },
        );
      }
      return denied();
    },
  },
  {
    method: "POST",
    pattern: "/api/auth/unlock",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      if (!checkUnlockRateLimit(actor.id)) {
        return Response.json(
          {
            error: "unlock_rate_limited",
            message: "Too many failed unlock attempts. Wait a few minutes and try again.",
          },
          { status: 429 },
        );
      }
      const parsed = unlockSchema.safeParse(await readJson(request));
      const denied = () =>
        Response.json(
          {
            error: "invalid_unlock_password",
            message: "Incorrect password for the locked account.",
          },
          { status: 401 },
        );
      if (!parsed.success || !actor.email) return denied();
      const verification = await publicAuthClient();
      try {
        const verified = await verification.auth.signInWithPassword({
          email: actor.email.trim().toLowerCase(),
          password: parsed.data.password,
        });
        const errStatus = Number((verified.error as { status?: number } | null)?.status || 0);
        if (errStatus >= 500) {
          return Response.json(
            {
              error: "auth_unavailable",
              message: "Authentication service is temporarily unavailable. Please retry.",
            },
            { status: 503 },
          );
        }
        if (verified.error || verified.data.user?.id !== actor.id) return denied();
        unlockAttempts.delete(actor.id);
        await withTransaction(async (tx) => {
          await writeAudit(
            tx,
            actor.id,
            "auth.session_unlocked",
            "user",
            actor.id,
            { locked: true },
            { locked: false },
          );
        }).catch(() => {});
        return Response.json({ unlocked: true, userId: actor.id });
      } finally {
        await verification.auth.signOut({ scope: "local" }).catch(() => {});
      }
    },
  },
  {
    method: "POST",
    pattern: "/api/auth/setup-owner",
    handler: async ({ request }) => {
      const parsed = ownerSchema.safeParse(await readJson(request));
      if (!parsed.success)
        return Response.json(
          {
            error: "invalid_owner",
            message:
              "Username: 3–32 letters, numbers, dot, dash or underscore. Password: at least 8 characters.",
          },
          { status: 400 },
        );
      const { first, execute } = await import("../db.server");
      const state = await first<{ setup_complete: boolean }>(
        "SELECT setup_complete FROM app_state WHERE id = 1",
      );
      const users = await first<{ total: string }>("SELECT COUNT(*) AS total FROM app_users");
      if (!state || state.setup_complete || Number(users?.total || 0) > 0)
        return Response.json(
          { error: "setup_closed", message: "The owner account already exists." },
          { status: 409 },
        );
      const { getSupabaseAdmin } = await import("../supabase.server");
      const created = await getSupabaseAdmin().auth.admin.createUser({
        email: syntheticEmail(parsed.data.username),
        password: parsed.data.password,
        email_confirm: true,
        user_metadata: { full_name: parsed.data.displayName },
      });
      if (created.error || !created.data.user)
        return Response.json(
          {
            error: "owner_create_failed",
            message: created.error?.message || "Account creation failed.",
          },
          { status: 400 },
        );
      await execute(
        "UPDATE app_users SET username = ?, display_name = ?, updated_at = clock_timestamp() WHERE id = ?",
        [parsed.data.username, parsed.data.displayName, created.data.user.id],
      );
      return Response.json({ ok: true }, { status: 201 });
    },
  },
  {
    method: "GET",
    pattern: "/api/me",
    handler: async ({ request }) => {
      // Identity probe: callable without a token so the client can tell an
      // unconfigured system (owner setup screen) from a plain signed-out visit.
      const supabaseConfig = publicSupabaseRuntimeConfig();
      const header = request.headers.get("Authorization") || "";
      const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (token && token.length <= 4096) {
        try {
          const { getSupabaseAdmin } = await import("@/server/supabase.server");
          const { data, error: authErr } = await getSupabaseAdmin().auth.getUser(token);
          const authErrStatus = Number((authErr as { status?: number } | null)?.status || 0);
          if (authErr && authErrStatus >= 500) {
            return Response.json(
              {
                error: "auth_unavailable",
                transient: true,
                message: "Authentication service is temporarily unavailable. Please retry.",
              },
              { status: 503 },
            );
          }
          const authUser = data?.user;
          if (authUser?.id) {
            const resolved = await resolveAuthorizedAppUser(authUser);
            if (resolved) {
              return Response.json({
                authenticated: true,
                ...(supabaseConfig ? { supabaseConfig } : {}),
                user: {
                  id: resolved.id,
                  email: resolved.email,
                  username: resolved.username,
                  name: resolved.display_name,
                  role: resolved.role,
                  isOwner: resolved.is_owner,
                  permissions: resolved.permissions,
                  customPermissions: resolved.custom_permissions,
                  hasLocalPassword: false,
                  authMethod: "email",
                  createdAt: resolved.created_at ?? null,
                },
              });
            }
            const { rows } = await import("../db.server");
            const [state] = await rows<{ setup_complete: boolean }>(
              "SELECT setup_complete FROM app_state WHERE id = 1",
            );
            const [{ total }] = await rows<{ total: string }>(
              "SELECT COUNT(*) AS total FROM app_users WHERE active = TRUE",
            );
            if (state && !state.setup_complete && Number(total) === 0)
              return Response.json({
                authenticated: true,
                user: null,
                setupRequired: true,
                ...(supabaseConfig ? { supabaseConfig } : {}),
              });
            return Response.json({
              authenticated: true,
              user: null,
              accountNotAssigned: true,
              ...(supabaseConfig ? { supabaseConfig } : {}),
            });
          }
        } catch (error) {
          console.error("[playpause-api] /api/me transient error:", error);
          return Response.json(
            {
              error: "auth_unavailable",
              transient: true,
              message: "Authentication check temporarily unavailable. Please retry.",
            },
            { status: 503 },
          );
        }
      }
      const { first } = await import("../db.server");
      const state = await first<{ setup_complete: boolean }>(
        "SELECT setup_complete FROM app_state WHERE id = 1",
      );
      const owners = await first<{ total: string }>(
        "SELECT COUNT(*) AS total FROM app_users WHERE active = TRUE",
      );
      if (state && !state.setup_complete && Number(owners?.total || 0) === 0)
        return Response.json({
          authenticated: false,
          setupRequired: true,
          ...(supabaseConfig ? { supabaseConfig } : {}),
        });
      return Response.json({
        authenticated: false,
        ...(supabaseConfig ? { supabaseConfig } : {}),
      });
    },
  },
  { method: "POST", pattern: "/api/logout", handler: () => Response.json({ ok: true }) },
  {
    method: "POST",
    pattern: "/api/auth/local-credentials",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const parsed = credentials.safeParse(await readJson(request));
      if (!parsed.success)
        return Response.json(
          {
            error: "invalid_local_credentials",
            message:
              "Use a display name of 1–191 characters and a password of at least 12 characters.",
          },
          { status: 400 },
        );
      const { displayName, password, currentPassword } = parsed.data;
      if (!currentPassword || !actor.email)
        return Response.json(
          {
            error: "current_password_required",
            message: "Enter the current password before changing local credentials.",
          },
          { status: 403 },
        );
      const verification = await publicAuthClient();
      const verified = await verification.auth.signInWithPassword({
        email: actor.email!,
        password: currentPassword,
      });
      if (verified.error || verified.data.user?.id !== actor.id)
        return Response.json(
          {
            error: "current_password_required",
            message: "Enter the current password before changing local credentials.",
          },
          { status: 403 },
        );
      try {
        const user = await withTransaction(async (tx) => {
          const current = await tx.first(
            "SELECT id,email,username,display_name,role,active,is_owner FROM app_users WHERE id=? FOR UPDATE",
            [actor.id],
          );
          if (!current || !current.active)
            throw Object.assign(new Error("Only an active account can set local credentials."), {
              status: 403,
              code: "inactive_account",
            });
          if (password !== undefined) {
            const { getSupabaseAdmin } = await import("../supabase.server");
            const result = await getSupabaseAdmin().auth.admin.updateUserById(actor.id, {
              password,
            });
            if (result.error)
              throw Object.assign(new Error(result.error.message), {
                status: 400,
                code: "credentials_update_failed",
              });
          }
          if (displayName !== undefined)
            await tx.execute(
              "UPDATE app_users SET display_name=?,updated_at=clock_timestamp() WHERE id=?",
              [displayName, actor.id],
            );
          await writeAudit(
            tx,
            actor.id,
            "auth.local_credentials_updated",
            "user",
            actor.id,
            { displayName: current.display_name },
            {
              displayName: displayName ?? current.display_name,
              passwordChanged: password !== undefined,
              isOwner: Boolean(current.is_owner),
            },
          );
          return {
            id: current.id,
            email: current.email,
            username: current.username,
            name: displayName ?? current.display_name,
            role: current.role,
            active: Boolean(current.active),
            isOwner: Boolean(current.is_owner),
          };
        });
        return Response.json({ ok: true, username: user.username, isOwner: user.isOwner, user });
      } catch (error: unknown) {
        const failure = error as { status?: number; code?: string; message?: string };
        if (failure.status)
          return Response.json(
            { error: failure.code || "credentials_update_failed", message: failure.message },
            { status: failure.status },
          );
        throw error;
      } finally {
        // The verification session is never returned to the caller or persisted.
        await verification.auth.signOut({ scope: "local" }).catch(() => {});
      }
    },
  },
];
