import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import {
  DiscordPurchaseError,
  DiscordStoreClient,
  type DiscordStoreClientOptions,
} from "../discord/store-client";
import { resolveDiscordPurchaseToken } from "../discord/purchase-token";
import { getRuntimeSettings } from "../settings";
import { runTransaction } from "../tx";
import type {
  FulfillmentAdapter,
  FulfillmentOrderContext,
  FulfillmentResult,
} from "./adapter";

const CURRENCY_RE = /^[a-z]{3}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

async function readDiscordConfig(): Promise<{
  token: string;
  paymentSourceId: string;
  currency: string;
  countryCode: string | undefined;
  baseUrl: string | undefined;
  timeoutMs: number | undefined;
  purchaseToken: string | undefined;
}> {
  // Settings saved in Admin → Settings override .env defaults.
  const settings = await getRuntimeSettings();
  const missing: string[] = [];
  const token = settings.discordAccountToken.trim();
  const paymentSourceId = settings.discordPaymentSourceId.trim();
  if (!token) missing.push("Discord account token");
  if (!paymentSourceId) missing.push("saved payment source");
  if (missing.length > 0) {
    throw new Error(
      `Discord gift fulfillment is not configured: missing ${missing.join(" and ")}. Add them in Admin → Settings.`,
    );
  }
  const currency = (settings.discordPaymentCurrency.trim() || "usd").toLowerCase();
  if (!CURRENCY_RE.test(currency)) {
    throw new Error(
      "DISCORD_PAYMENT_CURRENCY must be a 3-letter ISO 4217 code (e.g. usd).",
    );
  }
  const rawCountry = settings.discordPaymentCountryCode.trim();
  let countryCode: string | undefined;
  if (rawCountry) {
    countryCode = rawCountry.toUpperCase();
    if (!COUNTRY_RE.test(countryCode)) {
      throw new Error(
        "DISCORD_PAYMENT_COUNTRY_CODE must be a 2-letter ISO country code (e.g. US).",
      );
    }
  }
  return {
    token,
    paymentSourceId,
    currency,
    countryCode,
    baseUrl: settings.discordApiBaseUrl,
    timeoutMs: settings.discordPurchaseTimeoutMs,
    purchaseToken: settings.discordPurchaseToken || undefined,
  };
}

export interface DiscordGiftAdapterOptions {
  /** Test seam: inject a custom fetch (mock Discord API). */
  clientOptions?: Partial<Omit<DiscordStoreClientOptions, "token">>;
}

/**
 * Automatic fulfillment adapter: after an LTC payment is confirmed, buys the
 * exact collectible SKU as a gift with the configured Discord account/payment
 * source and returns `https://discord.com/gifts/<gift_code>`.
 *
 * Every outbound request is recorded as a PurchaseAttempt. A succeeded attempt
 * short-circuits future retries, and requests that never got a clear answer
 * from Discord are marked `unknown` so they are inspected before another
 * charge is attempted.
 */
export class DiscordGiftAdapter implements FulfillmentAdapter {
  readonly name = "discord_gift";
  private readonly clientOptions:
    | Partial<Omit<DiscordStoreClientOptions, "token">>
    | undefined;

  constructor(options: DiscordGiftAdapterOptions = {}) {
    this.clientOptions = options.clientOptions;
  }

  async fulfill(order: FulfillmentOrderContext): Promise<FulfillmentResult> {
    const config = await readDiscordConfig();
    const skuId = order.product.sku;

    const purchaseToken = await resolveDiscordPurchaseToken(
      config.purchaseToken,
    );
    const loadId = randomUUID();

    // Serialize the guard + attempt creation so two concurrent retries cannot
    // both start an outbound purchase.
    const attempt = await runTransaction(async (tx) => {
      const latest = await tx.purchaseAttempt.findFirst({
        where: { orderId: order.id },
        orderBy: { createdAt: "desc" },
      });
      if (latest?.status === "succeeded" && latest.giftUrl) {
        return {
          alreadyDelivered: {
            status: "delivered" as const,
            payload: latest.giftUrl,
            note: `Discord gift already purchased for SKU ${skuId} (code ${latest.giftCode ?? "unknown"}).`,
          },
        };
      }
      const now = Date.now();
      if (latest?.status === "pending") {
        const ageMs = now - latest.createdAt.getTime();
        if (ageMs < 2 * 60 * 1000) {
          throw new Error(
            "Another Discord purchase attempt for this order is already in progress. Wait a moment and refresh.",
          );
        }
        if (!order.allowUnknownOutcome) {
          throw new Error(
            "A previous Discord purchase attempt never recorded an outcome. Check the purchasing account (gift inventory / entitlements / purchase history), then retry with the override.",
          );
        }
      }
      if (latest?.status === "unknown" && !order.allowUnknownOutcome) {
        throw new Error(
          "The previous Discord purchase attempt has an unknown outcome (network error, timeout, server error or missing gift code). Check the purchasing account for a completed gift/entitlement before retrying, or enable the override to retry anyway.",
        );
      }
      return {
        attempt: await tx.purchaseAttempt.create({
          data: {
            orderId: order.id,
            adapter: this.name,
            loadId,
            purchaseToken,
            skuId,
            status: "pending",
          },
        }),
      };
    });

    if ("alreadyDelivered" in attempt && attempt.alreadyDelivered) {
      return attempt.alreadyDelivered;
    }
    const attemptId = attempt.attempt!.id;

    const client = new DiscordStoreClient({
      token: config.token,
      baseUrl: this.clientOptions?.baseUrl ?? config.baseUrl,
      timeoutMs: this.clientOptions?.timeoutMs ?? config.timeoutMs,
      fetchImpl: this.clientOptions?.fetchImpl,
    });

    try {
      const result = await client.purchaseGift({
        skuId,
        paymentSourceId: config.paymentSourceId,
        purchaseToken,
        loadId,
        currency: config.currency,
        countryCode: config.countryCode,
      });

      await prisma.purchaseAttempt.update({
        where: { id: attemptId },
        data: {
          status: "succeeded",
          giftCode: result.giftCode,
          giftUrl: result.giftUrl,
          httpStatus: 200,
        },
      });

      return {
        status: "delivered",
        payload: result.giftUrl,
        note: `Purchased SKU ${skuId} on Discord as a gift (code ${result.giftCode}).`,
      };
    } catch (error) {
      const known = error instanceof DiscordPurchaseError;
      await prisma.purchaseAttempt
        .update({
          where: { id: attemptId },
          data: {
            status: known && error.outcome === "rejected" ? "failed" : "unknown",
            httpStatus: known ? error.httpStatus : null,
            errorCode: known ? error.code : null,
            errorMessage: (error instanceof Error
              ? error.message
              : "Unexpected error during Discord purchase."
            ).slice(0, 1000),
            paymentId: known ? error.paymentId : null,
            redirectUrl: known ? error.redirectUrl : null,
          },
        })
        .catch((updateError: unknown) => {
          console.error(
            "[discord-gift] could not record failed purchase attempt",
            updateError,
          );
        });
      throw error;
    }
  }
}
