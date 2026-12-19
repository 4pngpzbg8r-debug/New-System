import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Object storage helpers: uploads land in the project's private media bucket
// (public buckets are blocked in this workspace); images are streamed back
// through the /api/public/media/* server route.
export const MEDIA_BUCKET = "playpause-media";

export function publicImageUrl(imageKey: string): string {
  return `/api/public/media/${imageKey}`;
}

export function mediaUploadPath(kind: string, filename: string): string {
  // The menu item schema validates image keys as playpause/<kind>/<uuid>.<ext>;
  // uploads always pass a sanitized uuid.ext filename here.
  const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-120) || "image";
  return `playpause/${kind}/${safeName}`;
}

export interface LocalMediaEntry {
  bytes: Uint8Array;
  contentType: string;
}

const SAFE_MEDIA_KEY = /^playpause\/(?:menu|inventory|membership)\/[A-Za-z0-9._-]+$/i;

function mediaDiskPath(imageKey: string): string | null {
  if (!SAFE_MEDIA_KEY.test(imageKey) || imageKey.includes("..")) return null;
  return join(tmpdir(), "playpause-media", imageKey.replace(/\//g, "__"));
}

function inferMimeFromKey(imageKey: string): string {
  const lower = imageKey.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "application/octet-stream";
}

const globalMedia = globalThis as typeof globalThis & {
  __playpauseLocalMedia?: Map<string, LocalMediaEntry>;
};

function localMediaStore(): Map<string, LocalMediaEntry> {
  if (!globalMedia.__playpauseLocalMedia) {
    globalMedia.__playpauseLocalMedia = new Map<string, LocalMediaEntry>();
  }
  return globalMedia.__playpauseLocalMedia;
}

export function saveLocalMedia(imageKey: string, bytes: Uint8Array, contentType: string): void {
  const store = localMediaStore();
  if (store.size > 500) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
  store.set(imageKey, { bytes, contentType });
  try {
    const diskPath = mediaDiskPath(imageKey);
    if (diskPath) {
      mkdirSync(join(tmpdir(), "playpause-media"), { recursive: true });
      writeFileSync(diskPath, bytes);
    }
  } catch {
    // Non-fatal in read-only runtimes.
  }
}

export function getLocalMedia(imageKey: string): LocalMediaEntry | null {
  const cached = localMediaStore().get(imageKey);
  if (cached) return cached;
  try {
    const diskPath = mediaDiskPath(imageKey);
    if (diskPath && existsSync(diskPath)) {
      const bytes = new Uint8Array(readFileSync(diskPath));
      const entry = { bytes, contentType: inferMimeFromKey(imageKey) };
      localMediaStore().set(imageKey, entry);
      return entry;
    }
  } catch {
    // Non-fatal in read-only runtimes.
  }
  return null;
}
