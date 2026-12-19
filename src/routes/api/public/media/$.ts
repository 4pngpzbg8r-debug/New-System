import { createFileRoute } from "@tanstack/react-router";

// Streams menu/inventory images from the private media bucket. Keys are
// server-generated and unguessable; image bytes contain no private data.
function inferImageMime(key: string, fallbackType?: string | null): string {
  if (fallbackType && fallbackType.startsWith("image/")) return fallbackType;
  const lower = key.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

export const Route = createFileRoute("/api/public/media/$")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const key = decodeURIComponent(params._splat || "").replace(/^\/+/, "");
        if (
          !key ||
          key.includes("..") ||
          key.length > 300 ||
          !/^playpause\/(?:menu|inventory|membership)\/[A-Za-z0-9._-]+$/i.test(key)
        ) {
          return Response.json({ error: "invalid_media_key" }, { status: 400 });
        }
        try {
          const { getLocalMedia, MEDIA_BUCKET } = await import("@/server/api/storage.server");
          const local = getLocalMedia(key);
          if (local) {
            return new Response(new Uint8Array(local.bytes), {
              headers: {
                "Content-Type": inferImageMime(key, local.contentType),
                "Cache-Control": "public, max-age=3600",
                "X-Content-Type-Options": "nosniff",
              },
            });
          }

          const { isDatabaseConfigured, isMockBackendAllowed } = await import("@/server/db.server");
          const mockOrNotFound = async () => {
            if (!isMockBackendAllowed()) {
              return Response.json({ error: "media_not_found" }, { status: 404 });
            }
            const { handleMockApiRequest } = await import("@/server/api/mock.server");
            return await handleMockApiRequest("GET", `/api/media/${key}`, request);
          };
          if (!isDatabaseConfigured()) {
            return await mockOrNotFound();
          }

          const { getSupabaseAdmin, isSupabaseConfigured } =
            await import("@/server/supabase.server");
          if (!isSupabaseConfigured()) {
            return await mockOrNotFound();
          }
          const { data, error } = await getSupabaseAdmin().storage.from(MEDIA_BUCKET).download(key);
          if (error || !data) {
            return await mockOrNotFound();
          }
          return new Response(data, {
            headers: {
              "Content-Type": inferImageMime(key, data.type),
              "Cache-Control": "public, max-age=86400, immutable",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          console.error("[playpause-media]", error);
          return Response.json({ error: "media_unavailable" }, { status: 503 });
        }
      },
    },
  },
});
