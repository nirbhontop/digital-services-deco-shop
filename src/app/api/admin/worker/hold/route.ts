import { jsonError, jsonOk } from "@/lib/api";
import { HttpError } from "@/lib/http-error";
import { parseWorkerJsonBody } from "@/lib/worker-auth";
import { holdWorkerOrder } from "@/lib/worker";
import { workerHoldSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/worker/hold
 * Auth: Bearer ADMIN_API_KEY or HMAC WORKER_HMAC_SECRET.
 * Body: { workerId, orderId, reason, screenshotPath? }
 * Releases the worker's lease, leaves the order pending fulfillment, and
 * records an operator note + fulfillment log entry for human review.
 */
export async function POST(request: Request): Promise<Response> {
  const parsed = await parseWorkerJsonBody(request, workerHoldSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await holdWorkerOrder(parsed.data);
    return jsonOk({ order });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[api/admin/worker/hold] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not place the order on hold.");
  }
}
