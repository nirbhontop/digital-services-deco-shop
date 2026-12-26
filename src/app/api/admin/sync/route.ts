import { errorResponse } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { executeSyncRequest } from "@/lib/sync-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/sync
 * Auth: admin session cookie (console) or x-admin-api-key / bearer token.
 * Runs the same worker as /api/sync and returns
 * { added, updated, matched, total, skipped, syncedAt }.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }
  return executeSyncRequest();
}
