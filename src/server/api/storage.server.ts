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
}

export function getLocalMedia(imageKey: string): LocalMediaEntry | null {
  return localMediaStore().get(imageKey) || null;
}
