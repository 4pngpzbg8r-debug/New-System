// Server-side SMS OTP (Mobile Code) authentication helper.
// Uses Twilio Messages REST API when TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER
// are configured. Stores only SHA-256 digests of 6-digit codes in a bounded TTL map and enforces
// single-use constant-time verification with rate limiting. Never accepts fake/hardcoded codes.
import crypto from "node:crypto";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_SEND_WINDOW_MS = 10 * 60 * 1000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_VERIFY_ATTEMPTS = 5;
const MAX_PENDING_OTPS = 500;

interface PendingOtp {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

interface SendWindow {
  count: number;
  expiresAt: number;
}

const globalOtp = globalThis as typeof globalThis & {
  __playpauseMobileOtps?: Map<string, PendingOtp>;
  __playpauseMobileSendLimits?: Map<string, SendWindow>;
};

function getOtpStore(): Map<string, PendingOtp> {
  if (!globalOtp.__playpauseMobileOtps) globalOtp.__playpauseMobileOtps = new Map();
  return globalOtp.__playpauseMobileOtps;
}

function getSendLimits(): Map<string, SendWindow> {
  if (!globalOtp.__playpauseMobileSendLimits) globalOtp.__playpauseMobileSendLimits = new Map();
  return globalOtp.__playpauseMobileSendLimits;
}

export function normalizeE164Phone(raw: unknown): string | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[\s\-().]/g, "");
  const withPlus = cleaned.startsWith("+") ? cleaned : cleaned.startsWith("00") ? `+${cleaned.slice(2)}` : `+${cleaned}`;
  return /^\+[1-9]\d{7,14}$/.test(withPlus) ? withPlus : null;
}

function hashOtp(phone: string, code: string): string {
  return crypto.createHash("sha256").update(`${phone}|${code}`, "utf8").digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function isTwilioSmsConfigured(): boolean {
  return Boolean(
    process.env["TWILIO_ACCOUNT_SID"]?.trim() &&
      process.env["TWILIO_AUTH_TOKEN"]?.trim() &&
      process.env["TWILIO_FROM_NUMBER"]?.trim(),
  );
}

export function getConfiguredOwnerPhone(): string | null {
  const raw = process.env["PLAYPAUSE_OWNER_PHONE"]?.trim();
  return raw ? normalizeE164Phone(raw) : null;
}

export function checkMobileOtpSendLimit(key: string): boolean {
  const now = Date.now();
  const limits = getSendLimits();
  for (const [k, v] of limits) {
    if (v.expiresAt <= now) limits.delete(k);
  }
  const entry = limits.get(key) || { count: 0, expiresAt: now + OTP_SEND_WINDOW_MS };
  if (entry.count >= OTP_MAX_SENDS) return false;
  entry.count += 1;
  limits.set(key, entry);
  return true;
}

export async function sendTwilioMobileOtp(
  phone: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string; message: string }> {
  const sid = process.env["TWILIO_ACCOUNT_SID"]?.trim();
  const authToken = process.env["TWILIO_AUTH_TOKEN"]?.trim();
  const from = process.env["TWILIO_FROM_NUMBER"]?.trim();
  if (!sid || !authToken || !from) {
    return {
      ok: false,
      status: 503,
      error: "sms_not_configured",
      message:
        "Mobile SMS verification is not configured yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER in Settings > Secrets, or sign in with your username and password.",
    };
  }

  const now = Date.now();
  const store = getOtpStore();
  for (const [k, v] of store) {
    if (v.expiresAt <= now) store.delete(k);
  }
  while (store.size >= MAX_PENDING_OTPS) {
    const oldest = store.keys().next().value;
    if (!oldest) break;
    store.delete(oldest);
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const body = new URLSearchParams({
    To: phone,
    From: from,
    Body: `Your PLAYPAUSE verification code is ${code}. It expires in 5 minutes.`,
  });

  const authHeader = Buffer.from(`${sid}:${authToken}`, "utf8").toString("base64");
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => null)) as { message?: string } | null;
      return {
        ok: false,
        status: 502,
        error: "sms_delivery_failed",
        message: errData?.message || "Could not deliver the SMS verification code.",
      };
    }
  } catch {
    return {
      ok: false,
      status: 502,
      error: "sms_delivery_failed",
      message: "Could not reach the SMS provider. Please try again.",
    };
  }

  store.set(phone, {
    codeHash: hashOtp(phone, code),
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
  });
  return { ok: true };
}

export function verifyStoredMobileOtp(
  phone: string,
  code: string,
): { ok: true } | { ok: false; status: number; error: string; message: string } {
  const cleanCode = String(code || "").trim();
  if (!/^\d{4,10}$/.test(cleanCode)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_otp_format",
      message: "Enter the numeric verification code sent to your phone.",
    };
  }

  const store = getOtpStore();
  const entry = store.get(phone);
  if (!entry || entry.expiresAt <= Date.now()) {
    store.delete(phone);
    return {
      ok: false,
      status: 401,
      error: "otp_expired",
      message: "Verification code expired or was not requested. Request a new code.",
    };
  }

  entry.attempts += 1;
  if (entry.attempts > OTP_MAX_VERIFY_ATTEMPTS) {
    store.delete(phone);
    return {
      ok: false,
      status: 429,
      error: "otp_attempts_exceeded",
      message: "Too many incorrect attempts. Request a new verification code.",
    };
  }

  const matches = safeEqualHex(hashOtp(phone, cleanCode), entry.codeHash);
  if (!matches) {
    return {
      ok: false,
      status: 401,
      error: "invalid_otp",
      message: "Incorrect verification code.",
    };
  }

  store.delete(phone);
  return { ok: true };
}
