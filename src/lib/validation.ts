import { z } from "zod";
import { ltcToSats } from "./ltc";
import { ORDER_STATUSES } from "./order-status";

export const orderIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{36}$/, "Invalid order id.");

export const orderIdParamsSchema = z.object({ id: orderIdSchema });

export const adminOrderIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9_-]{6,64}$/,
      "Order identifier must be an order id or order number.",
    ),
});

/** Discord collectible SKU ids are numeric strings (e.g. "1579627916692693103"). */
export const skuIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "skuId must be a collectible SKU id.");

// ── Public checkout ───────────────────────────────────────────────────────

export const createOrderSchema = z
  .object({
    skuId: skuIdSchema,
    buyerEmail: z
      .string()
      .trim()
      .email("Enter a valid email address.")
      .max(254, "Email address is too long.")
      .transform((value) => value.toLowerCase()),
    asset: z.string().trim().min(1).max(16).optional(),
    network: z.string().trim().min(1).max(16).optional(),
  })
  .strict();

// ── LTC webhook ───────────────────────────────────────────────────────────

export const txidSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-f0-9]{64}$/, "txid must be a 64-character hex string.");

export const ltcAmountSchema = z
  .string()
  .trim()
  .regex(
    /^\d{1,12}(?:\.\d{1,8})?$/,
    "amountLtc must be a decimal LTC amount with at most 8 decimals.",
  )
  .refine((value) => {
    const sats = ltcToSats(value);
    return sats !== null && sats > 0n;
  }, "amountLtc must be greater than zero.");

export const ltcWebhookSchema = z
  .object({
    txid: txidSchema,
    toAddress: z.string().trim().min(1).max(128),
    amountLtc: ltcAmountSchema,
    confirmations: z.number().int().min(0).max(100000),
    eventId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

// ── Sandbox helpers ───────────────────────────────────────────────────────

export const simulatePaymentSchema = z
  .object({
    orderId: orderIdSchema,
    mode: z.enum(["detect", "confirm"]),
  })
  .strict();

// ── Admin ─────────────────────────────────────────────────────────────────

export const adminLoginSchema = z
  .object({
    username: z.string().trim().min(1, "Username is required.").max(80),
    password: z.string().min(1, "Password is required.").max(256),
  })
  .strict();

const STATUS_FILTERS = ["all", ...ORDER_STATUSES] as const;

export const adminOrdersQuerySchema = z
  .object({
    status: z.enum(STATUS_FILTERS).default("all"),
    q: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(100),
  })
  .strict();

export const adminItemsQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    category: z.string().trim().max(40).optional(),
    filter: z.enum(["all", "overrides", "hidden"]).default("all"),
    limit: z.coerce.number().int().min(1).max(100).default(40),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

export const adminRetryFulfillmentSchema = z
  .object({
    allowUnknownOutcome: z.boolean().optional(),
  })
  .strict();

export const adminDeliverOrderSchema = z
  .object({
    deliveryPayload: z
      .string()
      .trim()
      .min(1, "Delivery payload cannot be empty.")
      .max(2000, "Delivery payload is too long.")
      .optional(),
    operatorNote: z
      .string()
      .trim()
      .max(1000, "Operator note is too long.")
      .optional(),
  })
  .strict();

export const adminUpdateOrderSchema = z
  .object({
    operatorNote: z
      .string()
      .trim()
      .max(1000, "Operator note is too long.")
      .optional(),
    status: z.literal("refunded").optional(),
    note: z.string().trim().max(1000, "Note is too long.").optional(),
  })
  .strict()
  .refine((value) => value.operatorNote !== undefined || value.status !== undefined, {
    message: "Provide operatorNote and/or status.",
  });

// ── Operator runtime settings (/admin/settings) ────────────────────────────

export const adminSettingsUpdateSchema = z
  .object({
    paymentMode: z.enum(["sandbox", "live"]).optional(),
    ltcWalletAddress: z.string().max(128).optional(),
    ltcRateMode: z.enum(["auto", "fixed"]).optional(),
    ltcManualRate: z.string().max(20).optional(),
    ltcRateMarginPercent: z.string().max(10).optional(),
    ltcRateUrl: z.string().max(500).optional(),
    ltcEsploraUrl: z.string().max(500).optional(),
    fulfillmentAdapter: z.enum(["manual_queue", "memu_worker"]).optional(),
    notificationProvider: z.enum(["console", "gmail", "smtp"]).optional(),
    gmailUser: z.string().max(254).optional(),
    gmailAppPassword: z.string().max(64).optional(),
    clearGmailAppPassword: z.boolean().optional(),
    smtpHost: z.string().max(253).optional(),
    smtpPort: z.number().int().min(1).max(65_535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().max(254).optional(),
    smtpFrom: z.string().max(320).optional(),
    smtpPassword: z.string().max(512).optional(),
    clearSmtpPassword: z.boolean().optional(),
  })
  .strict();

export const walletTestSchema = z
  .object({
    paymentMode: z.enum(["sandbox", "live"]).optional(),
    ltcWalletAddress: z.string().max(128).optional(),
    ltcRateMode: z.enum(["auto", "fixed"]).optional(),
    ltcManualRate: z.string().max(20).optional(),
    ltcRateMarginPercent: z.string().max(10).optional(),
    ltcRateUrl: z.string().max(500).optional(),
    ltcEsploraUrl: z.string().max(500).optional(),
  })
  .strict();

export const gmailTestSchema = z
  .object({
    gmailUser: z.string().max(254).optional(),
    gmailAppPassword: z.string().max(64).optional(),
  })
  .strict();

export const smtpTestSchema = z
  .object({
    smtpHost: z.string().max(253).optional(),
    smtpPort: z.number().int().min(1).max(65_535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().max(254).optional(),
    smtpFrom: z.string().max(320).optional(),
    smtpPassword: z.string().max(512).optional(),
  })
  .strict();

// --- MEmu / uiautomator2 worker fleet ---

export const workerHeartbeatSchema = z
  .object({
    workerId: z.string().trim().min(1).max(64),
    instanceName: z.string().trim().max(120).optional(),
    status: z.enum(["idle", "busy", "held", "paused", "error", "starting"]).default("idle"),
    currentOrderId: z.string().trim().min(1).max(64).nullable().optional(),
    memuAddr: z.string().trim().max(120).optional(),
    adbConnected: z.boolean().optional(),
    memuVmState: z.string().trim().max(80).optional(),
    version: z.string().trim().max(40).optional(),
    meta: z.record(z.unknown()).optional(),
    claim: z.boolean().optional(),
    skipOrderIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  })
  .strict();

export const workerDeliverSchema = z
  .object({
    workerId: z.string().trim().min(1).max(64),
    orderId: z.string().trim().min(1).max(64),
    deliveryPayload: z
      .string()
      .trim()
      .min(1, "deliveryPayload is required.")
      .max(4000, "deliveryPayload is too long."),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

export const workerHoldSchema = z
  .object({
    workerId: z.string().trim().min(1).max(64),
    orderId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(1, "reason is required.").max(1000),
    screenshotPath: z.string().trim().max(500).optional(),
  })
  .strict();

// --- External payment gateways (SHKeeper / NOWPayments) ---

export const shkeeperWebhookSchema = z
  .object({
    external_id: z.union([z.string(), z.number()]).transform(String),
    crypto: z.string().trim().min(1).max(40),
    addr: z.string().max(200).optional(),
    fiat: z.string().max(10).optional(),
    balance_crypto: z.string().trim().max(64).optional(),
    balance_fiat: z.string().trim().max(64).optional(),
    fee_percent: z.string().max(16).optional(),
    overpaid_fiat: z.string().max(32).optional(),
    paid: z.boolean().optional(),
    status: z.string().max(32).optional(),
    transactions: z
      .array(
        z
          .object({
            txid: z.string().trim().min(1).max(200),
            amount_crypto: z.string().trim().max(64).optional(),
            amount: z.string().trim().max(64).optional(),
            trigger: z.boolean().optional(),
            crypto: z.string().max(40).optional(),
          })
          .passthrough(),
      )
      .max(100)
      .optional()
      .default([]),
  })
  .passthrough();

export const nowpaymentsIpnSchema = z
  .object({
    payment_id: z.union([z.string(), z.number()]).transform(String).optional(),
    payment_status: z.string().trim().min(1).max(40),
    pay_address: z.string().max(200).optional(),
    price_amount: z.union([z.string(), z.number()]).optional(),
    price_currency: z.string().max(10).optional(),
    pay_currency: z.string().trim().min(1).max(40).optional(),
    pay_amount: z.union([z.string(), z.number()]).optional(),
    actually_paid: z.union([z.string(), z.number()]).optional(),
    order_id: z.union([z.string(), z.number()]).transform(String).optional(),
    order_description: z.string().max(500).optional(),
    payin_hash: z.string().trim().max(200).optional(),
    outcome_amount: z.union([z.string(), z.number()]).optional(),
    outcome_currency: z.string().max(40).optional(),
  })
  .passthrough();
