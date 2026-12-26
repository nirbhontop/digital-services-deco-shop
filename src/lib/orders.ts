import { Prisma } from "@prisma/client";
import { getEnv } from "./env";
import { generateOrderId, generateOrderNumber } from "./ltc";
import { sendOrderCreatedNotification } from "./notifications";
import { getPaymentProvider } from "./payment";
import { LivePaymentError } from "./payment/live-provider";
import type { PaymentQuote } from "./payment/provider";
import { prisma } from "./prisma";
import { buildRuleMap, resolvePrice } from "./pricing";

export class OrderError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "OrderError";
    this.status = status;
    this.code = code;
  }
}

export interface CreateOrderInput {
  /** The collectible's SKU id (ShopItem.skuId). */
  skuId: string;
  buyerEmail: string;
}

/**
 * Resolves the collectible's customer-facing price exactly like the storefront
 * (per-item override → PriceRule tier mapping → official USD price) and turns
 * it into a locked LTC quote.
 */
export function resolvePayableUsdCents(
  item: Parameters<typeof resolvePrice>[0],
  rules: Parameters<typeof buildRuleMap>[0],
): { ok: true; usdCents: number } | { ok: false; message: string } {
  const price = resolvePrice(item, buildRuleMap(rules).get(item.officialPriceCents));
  if (price.currency !== "USD") {
    return {
      ok: false,
      message:
        "This collectible is priced in Orbs and can't be bought with LTC.",
    };
  }
  if (!Number.isSafeInteger(price.amountCents) || price.amountCents <= 0) {
    return {
      ok: false,
      message:
        "This collectible has no payable USD price. Set a custom price first.",
    };
  }
  return { ok: true, usdCents: price.amountCents };
}

function paymentErrorToOrderError(error: unknown): never {
  if (error instanceof LivePaymentError) {
    throw new OrderError(error.status, error.code, error.message);
  }
  throw error;
}

/**
 * Creates an order for one collectible with a locked LTC quote and a deposit
 * address. Sandbox orders get a unique testnet address; live orders share the
 * operator's real wallet address and get a unique exact LTC amount. The
 * resolved price, rate, and expiry are persisted so later price edits or rate
 * moves never change what the buyer owes.
 */
export async function createOrder(input: CreateOrderInput) {
  const item = await prisma.shopItem.findUnique({
    where: { skuId: input.skuId },
  });
  if (!item || item.isHidden) {
    throw new OrderError(
      404,
      "ITEM_NOT_FOUND",
      "That collectible is not available for purchase.",
    );
  }

  const rules = await prisma.priceRule.findMany();
  const payable = resolvePayableUsdCents(item, rules);
  if (!payable.ok) {
    throw new OrderError(409, "NOT_PURCHASABLE_WITH_LTC", payable.message);
  }
  const usdCents = payable.usdCents;

  const env = getEnv();
  const provider = await getPaymentProvider();
  const now = new Date();
  let quote: PaymentQuote;
  try {
    quote = await provider.createQuote({
      usdCents,
      ttlMinutes: env.QUOTE_TTL_MINUTES,
      now,
    });
  } catch (error) {
    paymentErrorToOrderError(error);
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = generateOrderId();
    const orderNumber = generateOrderNumber(now);
    let ltcAddress: string;
    try {
      ltcAddress = await provider.createDepositAddress({ orderNumber });
    } catch (error) {
      paymentErrorToOrderError(error);
    }
    try {
      const order = await prisma.order.create({
        data: {
          id,
          orderNumber,
          buyerEmail: input.buyerEmail,
          itemSku: item.skuId,
          status: "pending_payment",
          ltcAddress,
          paymentMode: provider.mode,
          expectedLtcAmount: new Prisma.Decimal(quote.ltcAmount),
          receivedLtcAmount: new Prisma.Decimal(0),
          confirmations: 0,
          requiredConfirmations: env.LTC_REQUIRED_CONFIRMATIONS,
          quoteUsdCents: usdCents,
          ltcUsdRate: new Prisma.Decimal(quote.rateUsdPerLtc),
          expiresAt: quote.expiresAt,
          logs: {
            create: {
              action: "order_created",
              actor: "system",
              note: `Quote locked for ${env.QUOTE_TTL_MINUTES} minutes at ${quote.rateUsdPerLtc} USD/LTC for ${usdCents} cents (${provider.mode} payment rail).`,
            },
          },
        },
        include: { item: true },
      });
      await sendOrderCreatedNotification(order.id);
      return order;
    } catch (error) {
      lastError = error;
      const isUniqueViolation =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";
      if (!isUniqueViolation) throw error;
    }
  }

  console.error("[orders] could not allocate unique identifiers", lastError);
  throw new OrderError(
    500,
    "ORDER_CREATE_FAILED",
    "Could not allocate a unique order. Please try again.",
  );
}

/**
 * Marks unpaid orders past their quote window as `expired`. Only
 * `pending_payment` orders are expired; an order with a transaction already
 * seen (status `confirming`) is never expired while confirmations land.
 */
export async function expireStaleOrders(now: Date = new Date()): Promise<number> {
  const stale = await prisma.order.findMany({
    where: { status: "pending_payment", expiresAt: { lte: now } },
    select: { id: true },
    orderBy: { expiresAt: "asc" },
    take: 200,
  });

  let expired = 0;
  for (const row of stale) {
    const changed = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({
        where: {
          id: row.id,
          status: "pending_payment",
          expiresAt: { lte: now },
        },
        data: { status: "expired" },
      });
      if (result.count === 1) {
        await tx.fulfillmentLog.create({
          data: {
            orderId: row.id,
            action: "expired",
            actor: "system",
            note: "Payment window elapsed without a confirmed transaction.",
          },
        });
      }
      return result.count;
    });
    expired += changed;
  }
  return expired;
}
