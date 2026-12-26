import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { expireStaleOrders } from "@/lib/orders";
import { pairForShkeeperCode } from "@/lib/payment/assets";
import { PaymentProcessingError } from "@/lib/payment/processor";
import { processProviderPayment } from "@/lib/payment/provider-processor";
import { shkeeperWebhookSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_SKEW_SECONDS = 300;

function verifyShkeeperSignature(
  secret: string,
  rawBody: string,
  timestamp: string,
  signature: string,
): boolean {
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > MAX_SKEW_SECONDS) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  const provided = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * SHKeeper signs callbacks with the wallet API key; a comma-separated list in
 * SHKEEPER_WEBHOOK_SECRET allows rotating keys without dropping callbacks.
 */
function shkeeperSecrets(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[,\r\n]+/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function ok202(body: Record<string, unknown>): NextResponse {
  return NextResponse.json(body, { status: 202, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/webhooks/shkeeper
 * Signed with X-Shkeeper-Timestamp + X-Shkeeper-Signature
 * (hex HMAC-SHA256 of `${timestamp}.${rawBody}` using SHKEEPER_WEBHOOK_SECRET).
 * Records every callback transaction under the composite ledger key
 * (shkeeper, network, txid) and credits the external order once when paid.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const secrets = shkeeperSecrets(process.env.SHKEEPER_WEBHOOK_SECRET);
  if (secrets.length === 0) {
    return jsonError(503, "SHKEEPER_WEBHOOK_NOT_CONFIGURED", "SHKEEPER_WEBHOOK_SECRET is not configured.");
  }
  const rawBody = await request.text();
  const timestamp = request.headers.get("x-shkeeper-timestamp") ?? "";
  const signature = request.headers.get("x-shkeeper-signature") ?? "";
  const validSignature = secrets.some((secret) =>
    verifyShkeeperSignature(secret, rawBody, timestamp, signature),
  );
  if (!validSignature) {
    return jsonError(401, "UNAUTHORIZED", "Invalid SHKeeper webhook signature.");
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonError(400, "INVALID_JSON", "Webhook body must be valid JSON.");
  }
  const parsed = shkeeperWebhookSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return jsonError(400, "VALIDATION_ERROR", "Webhook payload is invalid.");
  }
  const payload = parsed.data;
  const pair = pairForShkeeperCode(payload.crypto);
  if (!pair) {
    return jsonError(400, "UNSUPPORTED_ASSET_NETWORK", `Unsupported SHKeeper crypto "${payload.crypto}".`);
  }

  const status = (payload.status ?? "").toUpperCase();
  const paid = payload.paid === true || status === "PAID" || status === "OVERPAID";
  const transactions = payload.transactions;
  if (transactions.length === 0) {
    return ok202({ ok: true, ignored: "no_transactions", orderReference: payload.external_id });
  }
  const trigger =
    transactions.find((tx) => tx.trigger === true) ??
    transactions[transactions.length - 1]!;
  const sumOfTx = (() => {
    let total = 0;
    for (const tx of transactions) {
      const value = Number(tx.amount_crypto ?? tx.amount ?? 0);
      if (Number.isFinite(value) && value > 0) total += value;
    }
    return total > 0 ? total.toFixed(8) : null;
  })();
  const appliedAmount = payload.balance_crypto ?? sumOfTx ?? trigger.amount_crypto ?? trigger.amount ?? "0";

  try {
    await expireStaleOrders();
    const results = [];
    // Audit-only entries for any additional transactions in the callback.
    for (const tx of transactions) {
      if (tx === trigger) continue;
      results.push(
        await processProviderPayment({
          provider: "shkeeper",
          asset: pair.asset,
          network: pair.network,
          orderReference: payload.external_id,
          txid: tx.txid,
          amountCrypto: tx.amount_crypto ?? tx.amount ?? appliedAmount,
          appliedAmountCrypto: appliedAmount,
          confirmations: paid ? 1 : 0,
          paid: false,
          ledgerCredit: false,
        }),
      );
    }
    const primary = await processProviderPayment({
      provider: "shkeeper",
      asset: pair.asset,
      network: pair.network,
      orderReference: payload.external_id,
      txid: trigger.txid,
      amountCrypto: trigger.amount_crypto ?? trigger.amount ?? appliedAmount,
      appliedAmountCrypto: appliedAmount,
      confirmations: paid ? 1 : 0,
      paid,
      ledgerCredit: true,
    });
    return ok202({ ok: true, result: primary, extra: results.length });
  } catch (error) {
    if (error instanceof PaymentProcessingError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[webhooks/shkeeper] processing failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not process the SHKeeper callback.");
  }
}
