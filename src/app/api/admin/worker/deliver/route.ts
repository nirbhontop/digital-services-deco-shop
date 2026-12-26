import { jsonError, jsonOk } from "@/lib/api";
import { HttpError } from "@/lib/http-error";
import { parseWorkerJsonBody } from "@/lib/worker-auth";
import { deliverWorkerOrder } from "@/lib/worker";
import { workerDeliverSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/admin/worker/deliver
 * Auth: Bearer ADMIN_API_KEY or HMAC WORKER_HMAC_SECRET.
 * Body: { workerId, orderId, deliveryPayload, note? }
 * Encrypts the payload, marks the leased order delivered, releases the lease,
 * logs the action and sends the buyer receipt notification.
 */
export async function POST(request: Request): Promise<Response> {
  const parsed = await parseWorkerJsonBody(request, workerDeliverSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await deliverWorkerOrder(parsed.data);
    return jsonOk({ order });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[api/admin/worker/deliver] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not deliver the order.");
  }
}
