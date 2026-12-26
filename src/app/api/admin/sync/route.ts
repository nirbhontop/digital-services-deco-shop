import { errorResponse } from "@/lib/api";
import { verifyAdminRequest } from "@/lib/auth";
import { executeSyncRequest } from "@/lib/sync-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/sync
 * Header: x-admin-api-key: <ADMIN_API_KEY>
 * Runs the same worker as /api/sync and returns { added, updated, total, ... }.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = verifyAdminRequest(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }
  return executeSyncRequest();
}
