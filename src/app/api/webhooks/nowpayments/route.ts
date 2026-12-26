import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { expireStaleOrders } from "@/lib/orders";
import { pairForNowpaymentsCode } from "@/lib/payment/assets";
import { PaymentProcessingError } from "@/lib/payment/processor";
import { processProviderPayment } from "@/lib/payment/provider-processor";
import { nowpaymentsIpnSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function verifyNowpaymentsSignature(
  secret: string,
  body: unknown,
  signatureHeader: string,
): boolean {
  const expected = createHmac("sha512", secret)
    .update(canonicalJson(body), "utf8")
    .digest("hex");
  const provided = signatureHeader.trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(provided)) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/webhooks/nowpayments
 * NOWPayments IPN: header `x-nowpayments-sig` = HMAC-SHA512 of the
 * alphabetically-sorted JSON body using NOWPAYMENTS_IPN_SECRET.
 * Ledger rows are keyed by (nowpayments, network, payin_hash|payment_id).
 */
export async function POST(request: NextRequest): Promise<Response> {
  const secret = process.env.NOWPAYMENTS_IPN_SECRET?.trim();
  if (!secret) {
    return jsonError(503, "NOWPAYMENTS_IPN_NOT_CONFIGURED", "NOWPAYMENTS_IPN_SECRET is not configured.");
  }
  const rawBody = await request.text();
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonError(400, "INVALID_JSON", "Webhook body must be valid JSON.");
  }
  const signature = request.headers.get("x-nowpayments-sig") ?? "";
  if (!verifyNowpaymentsSignature(secret, parsedJson, signature)) {
    return jsonError(401, "UNAUTHORIZED", "Invalid NOWPayments IPN signature.");
  }
  const parsed = nowpaymentsIpnSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return jsonError(400, "VALIDATION_ERROR", "Webhook payload is invalid.");
  }
  const payload = parsed.data;
  const orderReference = payload.order_id?.trim() || payload.payment_id?.trim() || "";
  if (!orderReference) {
    return jsonError(400, "VALIDATION_ERROR", "order_id or payment_id is required.");
  }
  const pair = pairForNowpaymentsCode(payload.pay_currency ?? "");
  if (!pair) {
    return jsonError(400, "UNSUPPORTED_ASSET_NETWORK", `Unsupported NOWPayments currency "${payload.pay_currency ?? ""}".`);
  }
  const status = payload.payment_status.toLowerCase();
  const txid = (payload.payin_hash?.trim() || payload.payment_id?.trim() || "").toLowerCase();
  if (!txid) {
    return jsonError(400, "VALIDATION_ERROR", "payment_id or payin_hash is required.");
  }

  // "waiting" events have no funds yet; nothing to ledger.
  if (status === "waiting") {
    return NextResponse.json(
      { ok: true, ignored: "waiting" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const paid = status === "finished" || status === "confirmed";
  const confirming = status === "confirming";
  const amountRaw =
    payload.actually_paid ??
    payload.pay_amount ??
    (status === "partially_paid" ? payload.outcome_amount : undefined);
  if (amountRaw === undefined || amountRaw === null || String(amountRaw).trim() === "") {
    return NextResponse.json(
      { ok: true, ignored: `no_amount:${status}` },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const amountCrypto = String(amountRaw);
  const appliedAmount =
    status === "partially_paid" && payload.pay_amount !== undefined && payload.pay_amount !== null
      ? String(payload.pay_amount)
      : amountCrypto;

  try {
    await expireStaleOrders();
    const result = await processProviderPayment({
      provider: "nowpayments",
      asset: pair.asset,
      network: pair.network,
      orderReference,
      providerPaymentId: payload.payment_id,
      txid,
      amountCrypto,
      appliedAmountCrypto: appliedAmount,
      confirmations: paid ? 1 : confirming ? 0 : 0,
      paid,
    });
    return NextResponse.json(
      { ok: true, result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PaymentProcessingError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[webhooks/nowpayments] processing failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not process the NOWPayments IPN.");
  }
}
