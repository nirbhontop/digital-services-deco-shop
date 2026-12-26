import { jsonError, jsonOk } from "@/lib/api";
import { parseWorkerJsonBody } from "@/lib/worker-auth";
import { heartbeatWorker } from "@/lib/worker";
import { workerHeartbeatSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/worker/heartbeat
 * Auth: Bearer ADMIN_API_KEY or HMAC WORKER_HMAC_SECRET.
 * Body: { workerId, status, currentOrderId?, claim?, memuAddr?, adbConnected?, ... }
 * Returns the heartbeat, lease details (if any) and queue depth.
 */
export async function POST(request: Request): Promise<Response> {
  const parsed = await parseWorkerJsonBody(request, workerHeartbeatSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const result = await heartbeatWorker(parsed.data);
    return jsonOk(result);
  } catch (error) {
    console.error("[api/admin/worker/heartbeat] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not record worker heartbeat.");
  }
}
