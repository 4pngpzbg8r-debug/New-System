// Central API dispatcher for the PLAYPAUSE backend. One splat server route
// (src/routes/api/public/$.ts) forwards every /api/public/* request here; the
// router strips the platform prefix and matches the ported route table.
import { errorResponse } from "@/server/http.server";

export interface ApiContext {
  request: Request;
  params: Record<string, string>;
}

export interface ApiRoute {
  method: string;
  pattern: string;
  handler: (ctx: ApiContext) => Promise<Response> | Response;
}

function match(pattern: string, segments: string[]): Record<string, string> | null {
  const parts = pattern.split("/").filter(Boolean);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const segment = segments[i]!;
    if (part.startsWith(":")) {
      if (!segment) return null;
      params[part.slice(1)] = decodeURIComponent(segment);
    } else if (part !== segment) {
      return null;
    }
  }
  return params;
}

export async function handleApiRequest(
  request: Request,
  splatParams: Record<string, string | undefined>,
): Promise<Response> {
  let path = new URL(request.url).pathname;
  if (path.startsWith("/api/public/")) path = "/api/" + path.slice("/api/public/".length);
  else if (path.startsWith("/api/public")) path = "/api";
  else path = "/api/" + (splatParams["_splat"] || splatParams["*"] || "");
  path = path.replace(/\/+$/, "") || "/api";
  const segments = path.split("/").filter(Boolean); // ['api', ...rest] matches pattern segments directly
  const method = request.method.toUpperCase();
  try {
    const { getDatabaseStatus, getMissingDatabaseEnvKeys } = await import("@/server/db.server");
    const dbStatus = getDatabaseStatus();
    if (!dbStatus.configured) {
      const allowMock =
        Boolean(process.env["VITEST"]) || process.env["PLAYPAUSE_ALLOW_MOCK"] === "true";
      if (allowMock && !dbStatus.explicitMode) {
        const { handleMockApiRequest } = await import("./mock.server");
        return await handleMockApiRequest(method, path, request);
      }
      if (method === "GET" && path === "/api/auth/google/url") {
        const { handleGoogleOAuthUrlRequest } = await import("@/server/oauth.server");
        return await handleGoogleOAuthUrlRequest();
      }
      const missingConfig = getMissingDatabaseEnvKeys();
      const missingNote =
        missingConfig.length > 0
          ? ` Missing server Secrets: ${missingConfig.join(", ")}. Add them in AI Studio Settings > Secrets and republish.`
          : "";
      if (path === "/api/system/health") {
        return Response.json(
          {
            ok: false,
            mode: "unconfigured",
            reachable: false,
            warningLevel: "unavailable",
            missingConfig,
            error: `Database credentials are not configured on this server.${missingNote}`,
          },
          { status: 503 },
        );
      }
      return Response.json(
        {
          error: "database_unavailable",
          missingConfig,
          message: `Persistent database connection is unavailable. Data was NOT modified.${missingNote}`,
        },
        { status: 503 },
      );
    }
    const { routes } = await import("./api-registry.server");
    for (const route of routes) {
      if (route.method !== method) continue;
      const params = match(route.pattern, segments);
      if (params) return await route.handler({ request, params });
    }
    return Response.json({ error: "api_route_not_found" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
