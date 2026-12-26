import type { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { getWorkerStatus } from "@/lib/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/worker/status
 * Auth: operator session cookie or Bearer / x-admin-api-key ADMIN_API_KEY.
 * Returns worker heartbeats, active leases and pending fulfillment count.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(auth.status, "UNAUTHORIZED", auth.error);
  }
  try {
    return jsonOk(await getWorkerStatus());
  } catch (error) {
    console.error("[api/admin/worker/status] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load worker status.");
  }
}
