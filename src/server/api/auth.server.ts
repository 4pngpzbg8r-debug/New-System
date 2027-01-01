import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { execute, first, rows, withTransaction } from "../db.server";
import { readJson, requireUser, resolveAuthorizedAppUser, writeAudit } from "../http.server";
import {
  createOpaqueKeyFetch,
  getSupabaseAdmin,
  getSupabasePublishableKey,
  getSupabaseUrl,
} from "../supabase.server";
import { tryRecoverLocalSupabaseEnv } from "../env-loader.server";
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
const refreshSchema = z.object({ refresh_token: z.string().min(10).max(512) }).strict();
const ownerSchema = z
  .object({
    username: usernameRule,
    displayName: z.string().trim().min(1).max(191),
    password: z.string().min(8).max(128),
    email: z.string().trim().email().max(254).optional(),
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
  return createClient(url, key, {
    global: { fetch: createOpaqueKeyFetch(key) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function publicSupabaseRuntimeConfig(): { url: string; publishableKey: string } | undefined {
  const url = getSupabaseUrl();
  const publishableKey = getSupabasePublishableKey();
  if (!url || !publishableKey) return undefined;
  return { url, publishableKey };
}

export const routes: ApiRoute[] = [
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

      const candidateEmails: string[] = [];
      const addCandidate = (value: string | null | undefined) => {
        const clean = String(value || "")
          .trim()
          .toLowerCase();
        if (clean && !candidateEmails.includes(clean)) candidateEmails.push(clean);
      };

      const matches = await rows<{ id: string; email: string | null }>(
        "SELECT id, email FROM app_users WHERE active = TRUE AND (" +
          "lower(trim(username)) = ? OR lower(trim(username)) = ? OR lower(trim(email)) = ? OR lower(split_part(COALESCE(trim(email), ''), '@', 1)) = ? OR lower(trim(display_name)) = ? OR lower(replace(trim(display_name), ' ', '')) = ?" +
          ") ORDER BY is_owner DESC",
        [normalized, compact, normalized, compact, normalized, compact],
      );
      for (const row of matches) {
        if (row.email) addCandidate(row.email);
      }

      const resolveAuthoritativeAuthEmails = async (ids: string[]) => {
        if (ids.length === 0) return;
        try {
          const admin = getSupabaseAdmin();
          const records = await Promise.all(
            ids
              .filter(Boolean)
              .map(async (id) => admin.auth.admin.getUserById(id).catch(() => null)),
          );
          for (const authRec of records) {
            const authEmail = authRec?.data?.user?.email;
            if (authEmail) addCandidate(authEmail);
          }
        } catch {
          /* ignore admin lookup errors */
        }
      };

      // If the user typed their linked contact/Google email (stored in management/owner auth
      // metadata while app_users uses a synthetic login email), resolve it too.
      if (normalized.includes("@")) {
        const managers = await rows<{ id: string; email: string | null }>(
          "SELECT u.id, u.email FROM app_users u INNER JOIN user_roles r ON r.user_id = u.id WHERE u.active = TRUE AND (u.is_owner = TRUE OR r.role = 'management') ORDER BY u.is_owner DESC LIMIT 20",
        );
        try {
          const admin = getSupabaseAdmin();
          const managerRecords = await Promise.all(
            managers
              .filter((mgr) => Boolean(mgr?.id))
              .map(async (mgr) => ({
                mgr,
                authRec: await admin.auth.admin.getUserById(mgr.id).catch(() => null),
              })),
          );
          for (const { mgr, authRec } of managerRecords) {
            const userObj = authRec?.data?.user;
            if (!userObj) continue;
            const meta = userObj.user_metadata as Record<string, unknown> | undefined;
            const linked = [
              userObj.email,
              meta?.["full_name"],
              meta?.["email"],
              meta?.["google_email"],
            ]
              .map((v) => String(v || "").trim().toLowerCase())
              .filter(Boolean);
            if (linked.includes(normalized)) {
              addCandidate(userObj.email || mgr.email);
            }
          }
        } catch {
          /* ignore metadata lookup errors */
        }
        addCandidate(normalized);
      }

      if (candidateEmails.length === 0 && matches.length > 0) {
        await resolveAuthoritativeAuthEmails(matches.map((m) => m.id));
      }
      if (candidateEmails.length === 0) return denied();

      let client = publicAuthClient();
      let supabaseConfig = publicSupabaseRuntimeConfig();
      let authRecoveryAttempted = false;
      let transientError: { status: number; code: string; message: string } | null = null;
      const trySignIn = async (emails: string[]): Promise<Response | null> => {
        for (const email of emails) {
          try {
            const { data, error } = await client.auth.signInWithPassword({ email, password });
            if (!error && data.session) {
              return Response.json({
                access_token: data.session.access_token,
                refresh_token: data.session.refresh_token,
                mode: "supabase",
                ...(supabaseConfig ? { supabaseConfig } : {}),
              });
            }
            const errObj = error as { status?: number; code?: string; message?: string } | null;
            const errStatus = Number(errObj?.status || 0);
            const errCode = String(errObj?.code || "").toLowerCase();
            const errMsg = String(errObj?.message || "");
            if (
              /invalid api key|no api key/i.test(errMsg) ||
              ((errStatus === 401 || errStatus === 403) && errCode !== "invalid_credentials")
            ) {
              if (!authRecoveryAttempted) {
                authRecoveryAttempted = true;
                const recovered = await tryRecoverLocalSupabaseEnv(
                  getSupabaseUrl(),
                  "invalid_key",
                );
                if (recovered) {
                  client = publicAuthClient();
                  supabaseConfig = publicSupabaseRuntimeConfig();
                  const retryRes = await client.auth.signInWithPassword({ email, password });
                  if (!retryRes.error && retryRes.data.session) {
                    return Response.json({
                      access_token: retryRes.data.session.access_token,
                      refresh_token: retryRes.data.session.refresh_token,
                      mode: "supabase",
                      ...(supabaseConfig ? { supabaseConfig } : {}),
                    });
                  }
                }
              }
              return Response.json(
                {
                  error: "auth_unavailable",
                  message:
                    "Authentication API key does not match the configured Supabase project. Update Settings → Secrets and republish.",
                },
                { status: 503 },
              );
            }
            if (errStatus === 429) {
              return Response.json(
                {
                  error: "auth_rate_limited",
                  message: "Too many sign-in attempts. Please wait a minute and try again.",
                },
                { status: 429 },
              );
            }
            if (
              errStatus >= 500 ||
              errStatus === 0 ||
              /fetch failed|network|timeout|timed out|econnreset|enotfound/i.test(errMsg)
            ) {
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
        return null;
      };

      const directHit = await trySignIn(candidateEmails);
      if (directHit) return directHit;

      // Retry with authoritative auth.users emails in case app_users.email drifted.
      if (!transientError && matches.length > 0) {
        const tried = new Set(candidateEmails);
        await resolveAuthoritativeAuthEmails(matches.map((m) => m.id));
        const extraEmails = candidateEmails.filter((e) => !tried.has(e));
        if (extraEmails.length > 0) {
          const fallbackHit = await trySignIn(extraEmails);
          if (fallbackHit) return fallbackHit;
        }
      }

      if (transientError) {
        const err = transientError as { status: number; code: string; message: string };
        return Response.json({ error: err.code, message: err.message }, { status: err.status });
      }
      return denied();
    },
  },
  {
    method: "POST",
    pattern: "/api/auth/refresh",
    handler: async ({ request }) => {
      const parsed = refreshSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return Response.json(
          { error: "invalid_refresh_token", message: "Refresh token is required." },
          { status: 400 },
        );
      }
      try {
        const client = publicAuthClient();
        const { data, error } = await client.auth.refreshSession({
          refresh_token: parsed.data.refresh_token,
        });
        if (error || !data?.session?.access_token) {
          return Response.json(
            { error: "authentication_required", message: "Session could not be refreshed." },
            { status: 401 },
          );
        }
        return Response.json({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
      } catch {
        return Response.json(
          {
            error: "auth_unavailable",
            message: "Authentication service is temporarily unavailable. Please retry.",
          },
          { status: 503 },
        );
      }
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
      const verification = publicAuthClient();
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
      const state = await first<{ setup_complete: boolean }>(
        "SELECT setup_complete FROM app_state WHERE id = 1",
      );
      const users = await first<{ total: string }>("SELECT COUNT(*) AS total FROM app_users");
      if (!state || state.setup_complete || Number(users?.total || 0) > 0)
        return Response.json(
          { error: "setup_closed", message: "The owner account already exists." },
          { status: 409 },
        );
      const ownerEmail = parsed.data.email?.toLowerCase();
      const authEmail = ownerEmail || syntheticEmail(parsed.data.username);
      const created = await getSupabaseAdmin().auth.admin.createUser({
        email: authEmail,
        password: parsed.data.password,
        email_confirm: true,
        user_metadata: {
          full_name: parsed.data.displayName,
          username: parsed.data.username,
          ...(ownerEmail ? { google_email: ownerEmail } : {}),
        },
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
        "INSERT INTO app_users (id, email, username, display_name, role, active, is_owner) VALUES (?, ?, ?, ?, 'management', TRUE, TRUE) " +
          "ON CONFLICT (id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name, role = 'management', active = TRUE, is_owner = TRUE, updated_at = clock_timestamp()",
        [created.data.user.id, authEmail, parsed.data.username, parsed.data.displayName],
      );
      await execute(
        "INSERT INTO user_roles (user_id, role) VALUES (?, 'management'::pp_role) ON CONFLICT (user_id, role) DO NOTHING",
        [created.data.user.id],
      );
      await execute("UPDATE app_state SET setup_complete = TRUE WHERE id = 1");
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
          const { data, error: authErr } = await getSupabaseAdmin().auth.getUser(token);
          const authErrStatus = Number((authErr as { status?: number } | null)?.status || 0);
          const authErrMsg = String(authErr?.message || "");
          if (
            authErr &&
            (authErrStatus >= 500 ||
              /fetch failed|network|timeout|timed out|econnreset|enotfound/i.test(authErrMsg))
          ) {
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
      try {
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
      } catch (error) {
        const errObj = error as { status?: number; code?: string; message?: string } | null;
        console.warn("[playpause-api] /api/me unauthenticated DB probe failed:", errObj?.message || error);
        if (errObj?.status === 503) {
          return Response.json(
            {
              error: errObj.code || "database_unavailable",
              transient: true,
              message: errObj.message || "Database service is temporarily unavailable. Please retry.",
              ...(supabaseConfig ? { supabaseConfig } : {}),
            },
            { status: 503 },
          );
        }
      }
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
      const verification = publicAuthClient();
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
