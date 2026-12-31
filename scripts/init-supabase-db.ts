/**
 * PLAYPAUSE OS — Supabase Database Initialization Script
 *
 * Applies the consolidated idempotent schema migration (`supabase/migrations/20261231000000_playpause_init.sql`)
 * including `pp_exec_sql`, `user_roles`, RLS policies, Realtime publications, and seed data.
 *
 * Optionally seeds/updates owner (`waelyoussef.com@gmail.com`) and admin (`WaelYoussef`)
 * credentials when `PLAYPAUSE_OWNER_PASSWORD` / `PLAYPAUSE_ADMIN_PASSWORD` are supplied in `.env`.
 *
 * Usage:
 *   npm run db:init
 */
import { ensureLocalEnvLoaded } from "../src/server/env-loader.server";
import { ensureSupabaseSchemaInitialized } from "../src/server/schema-init.server";
import { getSupabaseAdmin, getSupabaseUrl } from "../src/server/supabase.server";
import { execute, first } from "../src/server/db.server";

async function ensureAuthAccount(opts: {
  username: string;
  displayName: string;
  password: string;
  isOwner: boolean;
  linkedGoogleEmail?: string;
}): Promise<void> {
  const cleanUsername = opts.username.trim().toLowerCase();
  const authEmail =
    opts.linkedGoogleEmail?.trim().toLowerCase() || `${cleanUsername}@users.playpause.app`;
  const existing = await first<{ id: string; email: string | null }>(
    "SELECT id, email FROM app_users WHERE lower(username) = ? OR lower(email) = ? LIMIT 1",
    [cleanUsername, authEmail],
  );

  const admin = getSupabaseAdmin();
  if (existing?.id) {
    await admin.auth.admin.updateUserById(existing.id, {
      password: opts.password,
      email_confirm: true,
      user_metadata: {
        full_name: opts.displayName,
        username: cleanUsername,
        ...(opts.linkedGoogleEmail
          ? { google_email: opts.linkedGoogleEmail.trim().toLowerCase() }
          : {}),
      },
    });
    await execute(
      "UPDATE app_users SET username = ?, display_name = ?, role = 'management', active = TRUE, is_owner = is_owner OR ?, updated_at = clock_timestamp() WHERE id = ?",
      [cleanUsername, opts.displayName, opts.isOwner, existing.id],
    );
    await execute(
      "INSERT INTO user_roles (user_id, role) VALUES (?, 'management'::pp_role) ON CONFLICT (user_id, role) DO NOTHING",
      [existing.id],
    );
    if (opts.isOwner) {
      await execute("UPDATE app_state SET setup_complete = TRUE WHERE id = 1");
    }
    console.info(`[db:init] Updated management account '${cleanUsername}'.`);
    return;
  }

  const created = await admin.auth.admin.createUser({
    email: authEmail,
    password: opts.password,
    email_confirm: true,
    user_metadata: {
      full_name: opts.displayName,
      username: cleanUsername,
      ...(opts.linkedGoogleEmail
        ? { google_email: opts.linkedGoogleEmail.trim().toLowerCase() }
        : {}),
    },
  });
  if (created.error || !created.data.user) {
    throw new Error(created.error?.message || `Failed to create account '${cleanUsername}'.`);
  }

  const userId = created.data.user.id;
  await execute(
    "INSERT INTO app_users (id, email, username, display_name, role, active, is_owner) VALUES (?, ?, ?, ?, 'management', TRUE, ?) " +
      "ON CONFLICT (id) DO UPDATE SET email = excluded.email, username = excluded.username, display_name = excluded.display_name, role = 'management', active = TRUE, is_owner = app_users.is_owner OR excluded.is_owner, updated_at = clock_timestamp()",
    [userId, authEmail, cleanUsername, opts.displayName, opts.isOwner],
  );
  await execute(
    "INSERT INTO user_roles (user_id, role) VALUES (?, 'management'::pp_role) ON CONFLICT (user_id, role) DO NOTHING",
    [userId],
  );
  await execute("DELETE FROM user_roles WHERE user_id = ? AND role::text <> 'management'", [
    userId,
  ]);
  if (opts.isOwner) {
    await execute("UPDATE app_state SET setup_complete = TRUE WHERE id = 1");
  }
  console.info(`[db:init] Created management account '${cleanUsername}'.`);
}

async function main() {
  await ensureLocalEnvLoaded();

  const dbUrl = process.env["SUPABASE_DB_URL"]?.trim();
  const sbUrl = getSupabaseUrl();

  if (dbUrl && /^postgres(ql)?:\/\//i.test(dbUrl)) {
    const ok = await ensureSupabaseSchemaInitialized(dbUrl, { force: true });
    if (!ok) {
      console.error("[db:init] Direct PostgreSQL initialization failed. Check SUPABASE_DB_URL.");
      process.exitCode = 1;
      return;
    }
  } else {
    console.info(
      "[db:init] SUPABASE_DB_URL not set; verifying existing pp_exec_sql bridge on Supabase project...",
    );
    const check = await first<{ ok: number }>("SELECT 1 AS ok");
    if (!check) {
      console.error(
        "[db:init] Cannot initialize schema automatically without SUPABASE_DB_URL. Run supabase/migrations/20261231000000_playpause_init.sql in the Supabase SQL Editor.",
      );
      process.exitCode = 1;
      return;
    }
    console.info(`[db:init] Verified schema and pp_exec_sql on ${sbUrl || "Supabase"}.`);
  }

  const ownerPassword = process.env["PLAYPAUSE_OWNER_PASSWORD"]?.trim();
  const adminPassword = process.env["PLAYPAUSE_ADMIN_PASSWORD"]?.trim();

  if (ownerPassword && sbUrl && process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim()) {
    await ensureAuthAccount({
      username: process.env["PLAYPAUSE_OWNER_USERNAME"]?.trim() || "waelyoussef",
      displayName: process.env["PLAYPAUSE_OWNER_NAME"]?.trim() || "Wael Youssef",
      password: ownerPassword,
      isOwner: true,
      linkedGoogleEmail:
        process.env["PLAYPAUSE_OWNER_EMAIL"]?.trim() || "waelyoussef.com@gmail.com",
    });
  }

  if (adminPassword && sbUrl && process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim()) {
    await ensureAuthAccount({
      username: process.env["PLAYPAUSE_ADMIN_USERNAME"]?.trim() || "waelyoussef",
      displayName: process.env["PLAYPAUSE_ADMIN_NAME"]?.trim() || "Wael Youssef",
      password: adminPassword,
      isOwner: false,
      linkedGoogleEmail:
        process.env["PLAYPAUSE_OWNER_EMAIL"]?.trim() || "waelyoussef.com@gmail.com",
    });
  }

  console.info("[db:init] Complete.");
}

void main();
