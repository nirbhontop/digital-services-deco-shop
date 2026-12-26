import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { expireStaleOrders } from "@/lib/orders";
import {
  PaymentProcessingError,
  processLtcWebhook,
} from "@/lib/payment/processor";
import { ltcWebhookSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Payment confirmation can synchronously run the Discord gift purchase.
export const maxDuration = 60;

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * POST /api/webhooks/ltc
 *
 * Payment watcher / webhook endpoint. Requires header
 * `x-webhook-secret: <LTC_WEBHOOK_SECRET>`.
 *
 * Body: { txid, toAddress, amountLtc, confirmations, eventId? }
 *
 * Safe to retry: each txid can credit at most one order, confirmations only
 * move forward, and repeated events return the current state without
 * re-crediting, re-queueing, or re-notifying.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const env = getEnv();
  const provided = request.headers.get("x-webhook-secret");
  if (!provided || !secretsMatch(provided, env.LTC_WEBHOOK_SECRET)) {
    return jsonError(401, "UNAUTHORIZED", "Invalid webhook secret.");
  }

  const parsed = await parseJsonBody(request, ltcWebhookSchema);
  if (!parsed.ok) return parsed.response;

  try {
    // Any incoming observation first sweeps quotes whose window has elapsed.
    await expireStaleOrders();
    const result = await processLtcWebhook(parsed.data);
    return jsonOk({ ok: true, ...result });
  } catch (error) {
    if (error instanceof PaymentProcessingError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[webhooks/ltc] processing failed", error);
    return jsonError(
      500,
      "INTERNAL_ERROR",
      "Could not process the payment event.",
    );
  }
}
