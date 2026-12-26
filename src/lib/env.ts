import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(min).max(max).optional(),
  );

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  ADMIN_USERNAME: z.string().min(1, "ADMIN_USERNAME is required"),
  ADMIN_PASSWORD: z
    .string()
    .min(8, "ADMIN_PASSWORD must be at least 8 characters"),
  ADMIN_SESSION_SECRET: z
    .string()
    .min(32, "ADMIN_SESSION_SECRET must be at least 32 characters"),

  PAYLOAD_ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      "PAYLOAD_ENCRYPTION_KEY must be 64 hex characters (32 bytes)",
    ),

  // Default payment rail. Runtime overrides (Admin → Settings) take precedence
  // when saved in AppSetting; these env values remain the fallback.
  // mock = sandbox LTC; live = legacy direct LTC wallet watcher;
  // shkeeper / nowpayments = external gateway APIs (no local full nodes).
  PAYMENT_PROVIDER: z
    .enum(["mock", "live", "shkeeper", "nowpayments"])
    .default("mock"),
  // Optional secondary gateway tried if the primary quote call fails.
  PAYMENT_PROVIDER_FALLBACK: z.preprocess(
    emptyToUndefined,
    z.enum(["shkeeper", "nowpayments"]).optional(),
  ),
  SHKEEPER_URL: optionalString,
  SHKEEPER_API_KEY: optionalString,
  SHKEEPER_WEBHOOK_SECRET: optionalString,
  SHKEEPER_TIMEOUT_MS: optionalInt(1000, 120_000),
  NOWPAYMENTS_API_KEY: optionalString,
  NOWPAYMENTS_IPN_SECRET: optionalString,
  NOWPAYMENTS_API_URL: optionalString,
  NOWPAYMENTS_IPN_URL: optionalString,
  NOWPAYMENTS_TIMEOUT_MS: optionalInt(1000, 120_000),
  MOCK_LTC_USD_RATE: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, "MOCK_LTC_USD_RATE must be a decimal rate")
      .default("120.00")
      .refine((value) => Number(value) > 0, "MOCK_LTC_USD_RATE must be > 0"),
  ),
  // Live LTC receiving wallet (Litecoin mainnet). Also editable in Settings.
  LTC_WALLET_ADDRESS: optionalString,
  // "auto" fetches the LTC/USD rate from public exchange APIs; "fixed" uses
  // LTC_MANUAL_USD_RATE.
  LTC_RATE_MODE: z.preprocess(
    emptyToUndefined,
    z.enum(["auto", "fixed"]).default("auto"),
  ),
  LTC_MANUAL_USD_RATE: optionalString,
  LTC_RATE_MARGIN_PERCENT: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(
        /^\d{1,2}(?:\.\d{1,2})?$/,
        "LTC_RATE_MARGIN_PERCENT must be a number between 0 and 50",
      )
      .refine((value) => Number(value) >= 0 && Number(value) <= 50, {
        message: "LTC_RATE_MARGIN_PERCENT must be between 0 and 50",
      })
      .default("0"),
  ),
  // Optional custom LTC/USD rate endpoint (JSON) tried before built-in sources.
  LTC_RATE_API_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  // Esplora-compatible Litecoin mainnet API used by the built-in watcher.
  LTC_ESPLORA_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  QUOTE_TTL_MINUTES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(120).default(15),
  ),
  LTC_REQUIRED_CONFIRMATIONS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(12).default(2),
  ),
  LTC_WEBHOOK_SECRET: z
    .string()
    .min(16, "LTC_WEBHOOK_SECRET must be at least 16 characters"),

  FULFILLMENT_ADAPTER: z
    .enum(["manual_queue", "discord_gift"])
    .default("manual_queue"),

  // Run the expiry + paid recovery + live LTC watcher loop inside the Next.js
  // server process (instrumentation hook). Set "false" to run only `npm run worker`.
  EMBEDDED_WORKER: z.preprocess(
    emptyToUndefined,
    z.enum(["true", "false"]).default("true"),
  ),

  // Discord gift-purchase automation (used when FULFILLMENT_ADAPTER=discord_gift).
  // Server-side only: the account token is a user account token for the
  // dedicated purchasing account; never expose it to the browser.
  DISCORD_ACCOUNT_TOKEN: optionalString,
  DISCORD_PAYMENT_SOURCE_ID: optionalString,
  DISCORD_PAYMENT_CURRENCY: optionalString,
  DISCORD_PAYMENT_COUNTRY_CODE: optionalString,
  DISCORD_PURCHASE_TOKEN: optionalString,
  DISCORD_API_BASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().optional(),
  ),
  DISCORD_PURCHASE_TIMEOUT_MS: optionalInt(1000, 120_000),

  NOTIFICATION_PROVIDER: z.enum(["console", "gmail", "smtp"]).default("console"),
  // Gmail SMTP (address + 16-character Google app password). Also editable in
  // Admin -> Settings, where saved encrypted values take precedence.
  GMAIL_USER: optionalString,
  GMAIL_APP_PASSWORD: optionalString,
  APP_URL: z.string().url().default("http://localhost:3000"),
  SMTP_HOST: optionalString,
  SMTP_PORT: optionalInt(1, 65535),
  SMTP_SECURE: z.preprocess(
    emptyToUndefined,
    z.enum(["true", "false"]).optional(),
  ),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  SMTP_FROM: optionalString,

  WORKER_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1000).max(3_600_000).optional(),
  ),
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

/**
 * Parses and caches server-side environment configuration. Throws a readable
 * error listing every invalid variable; never call this from client code.
 */
export function getEnv(): AppEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}
