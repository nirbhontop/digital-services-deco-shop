import { errorResponse } from "@/lib/api";
import { verifySyncRequest } from "@/lib/auth";
import { executeSyncRequest } from "@/lib/sync-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request, allowCronSecret: boolean): Promise<Response> {
  const auth = verifySyncRequest(request, { allowCronSecret });
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "SYNC_NOT_CONFIGURED",
    });
  }
  return executeSyncRequest();
}

/**
 * POST /api/sync
 * Authorization: Bearer <SYNC_SECRET>
 */
export async function POST(request: Request): Promise<Response> {
  return handle(request, false);
}

/**
 * GET /api/sync
 * Same auth as POST, plus optional CRON_SECRET for Vercel Cron.
 */
export async function GET(request: Request): Promise<Response> {
  return handle(request, true);
}
