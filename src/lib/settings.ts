import { z } from "zod";
import { getCatalogSyncStatus } from "./catalog-sync";
import { decryptSecret, encryptSecret } from "./crypto";
import { getEnv } from "./env";
import {
  isValidGmailAppPassword,
  normalizeGmailAddress,
  normalizeGmailAppPassword,
} from "./gmail";
import {
  litecoinAddressKindLabel,
  validateLitecoinAddress,
} from "./ltc-address";
import { normalizeRateInput } from "./payment/rate";
import { prisma } from "./prisma";
import type {
  AdminSettingsDTO,
  AdminSettingsValues,
  FulfillmentAdapterSetting,
  LtcRateMode,
  NotificationProviderSetting,
  PaymentMode,
} from "./types";

/**
 * Server-side runtime settings for live LTC checkout and Discord gift
 * purchasing. Saved as one JSON row in AppSetting (`shop.runtime_settings_v1`)
 * and layered over the .env defaults, so the operator can configure the shop
 * from /admin/settings without editing files or restarting the server.
 *
 * The Discord account token is stored AES-256-GCM encrypted and never returned
 * to the browser (only a "configured / source / last 4" marker).
 */

export const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";
export const DEFAULT_ESPLORA_URL = "https://litecoinspace.org/api";
export const DEFAULT_DISCORD_API_BASE = "https://discord.com/api/v9";
export const DISCORD_PURCHASE_TOKEN_KEY = "discord.purchase_token";

export interface RuntimeSettings {
  paymentMode: PaymentMode;
  ltcWalletAddress: string;
  ltcRateMode: LtcRateMode;
  ltcManualRate: string;
  ltcRateMarginPercent: string;
  ltcRateUrl: string;
  ltcEsploraUrl: string;
  fulfillmentAdapter: FulfillmentAdapterSetting;
  /** Decrypted, server-only. Never include in API responses. */
  discordAccountToken: string;
  discordPaymentSourceId: string;
  discordPaymentCurrency: string;
  discordPaymentCountryCode: string;
  discordPurchaseToken: string;
  discordApiBaseUrl: string;
  discordPurchaseTimeoutMs: number;
  notificationProvider: NotificationProviderSetting;
  gmailUser: string;
  /** Decrypted, server-only Google app password. Never include in API responses. */
  gmailAppPassword: string;
}

const storedSettingsSchema = z
  .object({
    paymentMode: z.enum(["sandbox", "live"]).optional(),
    ltcWalletAddress: z.string().max(128).optional(),
    ltcRateMode: z.enum(["auto", "fixed"]).optional(),
    ltcManualRate: z.string().max(20).optional(),
    ltcRateMarginPercent: z.string().max(10).optional(),
    ltcRateUrl: z.string().max(500).optional(),
    ltcEsploraUrl: z.string().max(500).optional(),
    fulfillmentAdapter: z.enum(["manual_queue", "discord_gift"]).optional(),
    // Encrypted token. An empty string is an explicit "cleared" override.
    discordAccountTokenEnc: z.string().max(4000).optional(),
    discordPaymentSourceId: z.string().max(40).optional(),
    discordPaymentCurrency: z.string().max(10).optional(),
    discordPaymentCountryCode: z.string().max(10).optional(),
    discordPurchaseToken: z.string().max(64).optional(),
    discordApiBaseUrl: z.string().max(500).optional(),
    notificationProvider: z.enum(["console", "gmail", "smtp"]).optional(),
    gmailUser: z.string().max(254).optional(),
    // Encrypted Google app password. Empty string = explicitly cleared.
    gmailAppPasswordEnc: z.string().max(4000).optional(),
  })
  .partial();

type StoredSettings = z.infer<typeof storedSettingsSchema>;

export interface AdminSettingsUpdateInput {
  paymentMode?: PaymentMode;
  ltcWalletAddress?: string;
  ltcRateMode?: LtcRateMode;
  ltcManualRate?: string;
  ltcRateMarginPercent?: string;
  ltcRateUrl?: string;
  ltcEsploraUrl?: string;
  fulfillmentAdapter?: FulfillmentAdapterSetting;
  discordAccountToken?: string;
  clearDiscordAccountToken?: boolean;
  discordPaymentSourceId?: string;
  discordPaymentCurrency?: string;
  discordPaymentCountryCode?: string;
  discordPurchaseToken?: string;
  discordApiBaseUrl?: string;
  notificationProvider?: NotificationProviderSetting;
  gmailUser?: string;
  gmailAppPassword?: string;
  clearGmailAppPassword?: boolean;
}

export class SettingsValidationError extends Error {
  readonly details: Record<string, string>;

  constructor(details: Record<string, string>) {
    super("Some settings need attention.");
    this.name = "SettingsValidationError";
    this.details = details;
  }
}

function parseStoredSettings(raw: string | undefined): StoredSettings {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = storedSettingsSchema.safeParse(parsed);
    return result.success ? result.data : {};
  } catch {
    return {};
  }
}

function envDefaults(): RuntimeSettings {
  const env = getEnv();
  return {
    paymentMode: env.PAYMENT_PROVIDER === "mock" ? "sandbox" : "live",
    ltcWalletAddress: env.LTC_WALLET_ADDRESS?.trim() ?? "",
    ltcRateMode: env.LTC_RATE_MODE,
    ltcManualRate: env.LTC_MANUAL_USD_RATE?.trim() ?? "",
    ltcRateMarginPercent: env.LTC_RATE_MARGIN_PERCENT,
    ltcRateUrl: env.LTC_RATE_API_URL?.trim() ?? "",
    ltcEsploraUrl: (env.LTC_ESPLORA_URL?.trim() || DEFAULT_ESPLORA_URL).replace(
      /\/+$/,
      "",
    ),
    fulfillmentAdapter:
      env.FULFILLMENT_ADAPTER === "discord_gift" ? "discord_gift" : "manual_queue",
    discordAccountToken: env.DISCORD_ACCOUNT_TOKEN?.trim() ?? "",
    discordPaymentSourceId: env.DISCORD_PAYMENT_SOURCE_ID?.trim() ?? "",
    discordPaymentCurrency: (env.DISCORD_PAYMENT_CURRENCY?.trim() || "usd").toLowerCase(),
    discordPaymentCountryCode: (env.DISCORD_PAYMENT_COUNTRY_CODE?.trim() || "").toUpperCase(),
    discordPurchaseToken: env.DISCORD_PURCHASE_TOKEN?.trim() ?? "",
    discordApiBaseUrl: (
      env.DISCORD_API_BASE_URL?.trim() || DEFAULT_DISCORD_API_BASE
    ).replace(/\/+$/, ""),
    discordPurchaseTimeoutMs: env.DISCORD_PURCHASE_TIMEOUT_MS ?? 25_000,
    notificationProvider: env.NOTIFICATION_PROVIDER,
    gmailUser: env.GMAIL_USER?.trim().toLowerCase() ?? "",
    gmailAppPassword: normalizeGmailAppPassword(env.GMAIL_APP_PASSWORD ?? ""),
  };
}

function decryptStoredValue(encrypted: string, label: string): string {
  if (!encrypted) return "";
  try {
    return decryptSecret(encrypted);
  } catch (error) {
    console.error(
      `[settings] could not decrypt the saved ${label} — re-save it in Admin → Settings`,
      error instanceof Error ? error.message : error,
    );
    return "";
  }
}

function mergeSettings(
  env: RuntimeSettings,
  stored: StoredSettings,
): RuntimeSettings {
  return {
    paymentMode: stored.paymentMode ?? env.paymentMode,
    ltcWalletAddress: stored.ltcWalletAddress ?? env.ltcWalletAddress,
    ltcRateMode: stored.ltcRateMode ?? env.ltcRateMode,
    ltcManualRate: stored.ltcManualRate ?? env.ltcManualRate,
    ltcRateMarginPercent:
      stored.ltcRateMarginPercent ?? env.ltcRateMarginPercent,
    ltcRateUrl: stored.ltcRateUrl ?? env.ltcRateUrl,
    ltcEsploraUrl:
      stored.ltcEsploraUrl === undefined
        ? env.ltcEsploraUrl
        : stored.ltcEsploraUrl.trim() === ""
          ? DEFAULT_ESPLORA_URL
          : stored.ltcEsploraUrl.replace(/\/+$/, ""),
    fulfillmentAdapter: stored.fulfillmentAdapter ?? env.fulfillmentAdapter,
    discordAccountToken:
      stored.discordAccountTokenEnc !== undefined
        ? decryptStoredValue(stored.discordAccountTokenEnc, "Discord account token")
        : env.discordAccountToken,
    discordPaymentSourceId:
      stored.discordPaymentSourceId ?? env.discordPaymentSourceId,
    discordPaymentCurrency: (
      stored.discordPaymentCurrency ??
      env.discordPaymentCurrency ??
      "usd"
    ).toLowerCase(),
    discordPaymentCountryCode: (
      stored.discordPaymentCountryCode ??
      env.discordPaymentCountryCode ??
      ""
    ).toUpperCase(),
    discordPurchaseToken: stored.discordPurchaseToken ?? env.discordPurchaseToken,
    discordApiBaseUrl:
      stored.discordApiBaseUrl === undefined
        ? env.discordApiBaseUrl
        : stored.discordApiBaseUrl.trim() === ""
          ? DEFAULT_DISCORD_API_BASE
          : stored.discordApiBaseUrl.replace(/\/+$/, ""),
    discordPurchaseTimeoutMs: env.discordPurchaseTimeoutMs,
    notificationProvider: stored.notificationProvider ?? env.notificationProvider,
    gmailUser: stored.gmailUser ?? env.gmailUser,
    gmailAppPassword:
      stored.gmailAppPasswordEnc !== undefined
        ? decryptStoredValue(stored.gmailAppPasswordEnc, "Gmail app password")
        : env.gmailAppPassword,
  };
}

interface SettingsState {
  env: RuntimeSettings;
  stored: StoredSettings;
  settings: RuntimeSettings;
}

async function loadSettingsState(): Promise<SettingsState> {
  const row = await prisma.appSetting.findUnique({
    where: { key: RUNTIME_SETTINGS_KEY },
  });
  const env = envDefaults();
  const stored = parseStoredSettings(row?.value);
  return { env, stored, settings: mergeSettings(env, stored) };
}

/** Effective runtime settings: saved admin settings over .env defaults. */
export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  const { settings } = await loadSettingsState();
  return settings;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const PRINTABLE_TOKEN_RE = /^\S{8,500}$/;
const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCE_ID_RE = /^\d{1,25}$/;
const CURRENCY_RE = /^[a-z]{3}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

function validationError(
  wallet: ReturnType<typeof validateLitecoinAddress>,
): string | null {
  return wallet.valid ? null : wallet.error;
}

/**
 * Applies a partial update from /admin/settings, validates the merged state
 * for the selected modes and persists overrides. Throws
 * SettingsValidationError with per-field messages when something is invalid.
 */
export async function updateRuntimeSettings(
  input: AdminSettingsUpdateInput,
): Promise<AdminSettingsDTO> {
  const state = await loadSettingsState();
  const nextStored: StoredSettings = { ...state.stored };
  const nextEffective: RuntimeSettings = { ...state.settings };
  const details: Record<string, string> = {};

  if (input.paymentMode !== undefined) {
    nextStored.paymentMode = input.paymentMode;
    nextEffective.paymentMode = input.paymentMode;
  }

  if (input.ltcWalletAddress !== undefined) {
    const trimmed = input.ltcWalletAddress.trim();
    if (trimmed === "") {
      nextStored.ltcWalletAddress = "";
      nextEffective.ltcWalletAddress = "";
    } else {
      const check = validateLitecoinAddress(trimmed);
      if (!check.valid) {
        details.ltcWalletAddress = check.error;
      } else {
        nextStored.ltcWalletAddress = check.normalized;
        nextEffective.ltcWalletAddress = check.normalized;
      }
    }
  }

  if (input.ltcRateMode !== undefined) {
    nextStored.ltcRateMode = input.ltcRateMode;
    nextEffective.ltcRateMode = input.ltcRateMode;
  }

  if (input.ltcManualRate !== undefined) {
    const trimmed = input.ltcManualRate.trim();
    if (trimmed === "") {
      nextStored.ltcManualRate = "";
      nextEffective.ltcManualRate = "";
    } else {
      const normalized = normalizeRateInput(trimmed);
      if (!normalized) {
        details.ltcManualRate =
          "Enter a USD per LTC rate like 120.00 (0.01–1,000,000, max 2 decimals).";
      } else {
        nextStored.ltcManualRate = normalized;
        nextEffective.ltcManualRate = normalized;
      }
    }
  }

  if (input.ltcRateMarginPercent !== undefined) {
    const trimmed = input.ltcRateMarginPercent.trim() || "0";
    if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(trimmed)) {
      details.ltcRateMarginPercent =
        "Enter a margin percentage between 0 and 50 (max 2 decimals).";
    } else {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 50) {
        details.ltcRateMarginPercent =
          "Margin must be between 0 and 50 percent.";
      } else {
        nextStored.ltcRateMarginPercent = trimmed;
        nextEffective.ltcRateMarginPercent = trimmed;
      }
    }
  }

  if (input.ltcRateUrl !== undefined) {
    const trimmed = input.ltcRateUrl.trim();
    if (trimmed !== "" && !isHttpUrl(trimmed)) {
      details.ltcRateUrl = "Enter an http(s) URL or leave empty for the built-in rate sources.";
    } else {
      nextStored.ltcRateUrl = trimmed;
      nextEffective.ltcRateUrl = trimmed;
    }
  }

  if (input.ltcEsploraUrl !== undefined) {
    const trimmed = input.ltcEsploraUrl.trim();
    if (trimmed !== "" && !isHttpUrl(trimmed)) {
      details.ltcEsploraUrl = "Enter an http(s) URL or leave empty for the default explorer.";
    } else {
      const normalized = trimmed === "" ? "" : trimmed.replace(/\/+$/, "");
      nextStored.ltcEsploraUrl = normalized;
      nextEffective.ltcEsploraUrl = normalized || DEFAULT_ESPLORA_URL;
    }
  }

  if (input.fulfillmentAdapter !== undefined) {
    nextStored.fulfillmentAdapter = input.fulfillmentAdapter;
    nextEffective.fulfillmentAdapter = input.fulfillmentAdapter;
  }

  if (input.clearDiscordAccountToken === true) {
    nextStored.discordAccountTokenEnc = "";
    nextEffective.discordAccountToken = "";
  } else if (input.discordAccountToken !== undefined) {
    const token = input.discordAccountToken.trim();
    if (token !== "") {
      if (!PRINTABLE_TOKEN_RE.test(token)) {
        details.discordAccountToken =
          "That does not look like a Discord account token. Paste the full token with no spaces.";
      } else {
        nextStored.discordAccountTokenEnc = encryptSecret(token);
        nextEffective.discordAccountToken = token;
      }
    }
  }

  if (input.discordPaymentSourceId !== undefined) {
    const trimmed = input.discordPaymentSourceId.trim();
    if (trimmed !== "" && !SOURCE_ID_RE.test(trimmed)) {
      details.discordPaymentSourceId =
        "Select a saved payment source or paste its numeric ID.";
    } else {
      nextStored.discordPaymentSourceId = trimmed;
      nextEffective.discordPaymentSourceId = trimmed;
    }
  }

  if (input.discordPaymentCurrency !== undefined) {
    const trimmed = input.discordPaymentCurrency.trim().toLowerCase();
    if (!CURRENCY_RE.test(trimmed)) {
      details.discordPaymentCurrency =
        "Enter a 3-letter currency code like usd.";
    } else {
      nextStored.discordPaymentCurrency = trimmed;
      nextEffective.discordPaymentCurrency = trimmed;
    }
  }

  if (input.discordPaymentCountryCode !== undefined) {
    const trimmed = input.discordPaymentCountryCode.trim().toUpperCase();
    if (trimmed !== "" && !COUNTRY_RE.test(trimmed)) {
      details.discordPaymentCountryCode =
        "Enter a 2-letter country code like US, or leave empty.";
    } else {
      nextStored.discordPaymentCountryCode = trimmed;
      nextEffective.discordPaymentCountryCode = trimmed;
    }
  }

  if (input.discordPurchaseToken !== undefined) {
    const trimmed = input.discordPurchaseToken.trim();
    if (trimmed !== "" && !UUID_V4_RE.test(trimmed)) {
      details.discordPurchaseToken =
        "Purchase token must be a UUIDv4, or leave empty to auto-generate one.";
    } else {
      nextStored.discordPurchaseToken = trimmed;
      nextEffective.discordPurchaseToken = trimmed;
    }
  }

  if (input.discordApiBaseUrl !== undefined) {
    const trimmed = input.discordApiBaseUrl.trim();
    if (trimmed !== "" && !isHttpUrl(trimmed)) {
      details.discordApiBaseUrl =
        "Enter an http(s) URL or leave empty for https://discord.com/api/v9.";
    } else {
      nextStored.discordApiBaseUrl =
        trimmed === "" ? "" : trimmed.replace(/\/+$/, "");
      nextEffective.discordApiBaseUrl =
        trimmed === "" ? DEFAULT_DISCORD_API_BASE : trimmed.replace(/\/+$/, "");
    }
  }

  if (input.notificationProvider !== undefined) {
    nextStored.notificationProvider = input.notificationProvider;
    nextEffective.notificationProvider = input.notificationProvider;
  }

  if (input.gmailUser !== undefined) {
    const trimmed = input.gmailUser.trim();
    if (trimmed === "") {
      nextStored.gmailUser = "";
      nextEffective.gmailUser = "";
    } else {
      const normalized = normalizeGmailAddress(trimmed);
      if (!normalized) {
        details.gmailUser =
          "Enter a valid Gmail address like yourshop@gmail.com.";
      } else {
        nextStored.gmailUser = normalized;
        nextEffective.gmailUser = normalized;
      }
    }
  }

  if (input.clearGmailAppPassword === true) {
    nextStored.gmailAppPasswordEnc = "";
    nextEffective.gmailAppPassword = "";
  } else if (input.gmailAppPassword !== undefined) {
    const raw = input.gmailAppPassword.trim();
    if (raw !== "") {
      const normalized = normalizeGmailAppPassword(raw);
      if (!isValidGmailAppPassword(normalized)) {
        details.gmailAppPassword =
          "Google app passwords are 16 letters/digits (spaces between the groups are fine). Generate one in your Google Account → Security → App passwords.";
      } else {
        nextStored.gmailAppPasswordEnc = encryptSecret(normalized);
        nextEffective.gmailAppPassword = normalized;
      }
    }
  }

  if (Object.keys(details).length === 0) {
    const activeEnvProvider = getEnv().PAYMENT_PROVIDER;
    const requiresLtcWallet =
      activeEnvProvider === "mock" || activeEnvProvider === "live";
    if (nextEffective.paymentMode === "live" && requiresLtcWallet) {
      const walletError = validationError(
        validateLitecoinAddress(nextEffective.ltcWalletAddress),
      );
      if (walletError) details.ltcWalletAddress = walletError;
      if (nextEffective.ltcRateMode === "fixed" && !normalizeRateInput(nextEffective.ltcManualRate)) {
        details.ltcManualRate =
          "Fixed rate mode needs a valid USD per LTC rate (e.g. 120.00).";
      }
    }
    if (nextEffective.notificationProvider === "gmail") {
      if (!normalizeGmailAddress(nextEffective.gmailUser)) {
        details.gmailUser =
          "Gmail sending needs your Gmail address (e.g. yourshop@gmail.com).";
      }
      if (!isValidGmailAppPassword(nextEffective.gmailAppPassword)) {
        details.gmailAppPassword =
          "Gmail sending needs a 16-character Google app password. Generate one in your Google Account → Security → App passwords.";
      }
    }
  }

  if (Object.keys(details).length > 0) {
    throw new SettingsValidationError(details);
  }

  const value = JSON.stringify(nextStored);
  await prisma.appSetting.upsert({
    where: { key: RUNTIME_SETTINGS_KEY },
    update: { value },
    create: { key: RUNTIME_SETTINGS_KEY, value },
  });
  return getAdminSettings();
}

/** Browser-safe settings snapshot: secrets are reduced to status markers. */
export async function getAdminSettings(): Promise<AdminSettingsDTO> {
  const { env, stored, settings } = await loadSettingsState();
  const walletCheck = validateLitecoinAddress(settings.ltcWalletAddress);
  const toValues = (): AdminSettingsValues => ({
    paymentMode: settings.paymentMode,
    ltcWalletAddress: settings.ltcWalletAddress,
    ltcRateMode: settings.ltcRateMode,
    ltcManualRate: settings.ltcManualRate,
    ltcRateMarginPercent: settings.ltcRateMarginPercent,
    ltcRateUrl: settings.ltcRateUrl,
    ltcEsploraUrl: settings.ltcEsploraUrl,
    fulfillmentAdapter: settings.fulfillmentAdapter,
    discordPaymentSourceId: settings.discordPaymentSourceId,
    discordPaymentCurrency: settings.discordPaymentCurrency || "usd",
    discordPaymentCountryCode: settings.discordPaymentCountryCode,
    discordPurchaseToken: settings.discordPurchaseToken,
    discordApiBaseUrl: settings.discordApiBaseUrl,
    notificationProvider: settings.notificationProvider,
    gmailUser: settings.gmailUser,
  });

  const tokenSource: "saved" | "environment" | "none" =
    stored.discordAccountTokenEnc !== undefined
      ? settings.discordAccountToken
        ? "saved"
        : "none"
      : env.discordAccountToken
        ? "environment"
        : "none";
  const gmailSecretSource: "saved" | "environment" | "none" =
    stored.gmailAppPasswordEnc !== undefined
      ? settings.gmailAppPassword
        ? "saved"
        : "none"
      : env.gmailAppPassword
        ? "environment"
        : "none";
  const discordReady = Boolean(
    settings.discordAccountToken &&
      SOURCE_ID_RE.test(settings.discordPaymentSourceId) &&
      CURRENCY_RE.test(settings.discordPaymentCurrency),
  );

  const issues: string[] = [];
  if (settings.paymentMode === "live") {
    const appEnv = getEnv();
    const envProvider = appEnv.PAYMENT_PROVIDER;
    if (envProvider === "shkeeper") {
      if (!appEnv.SHKEEPER_URL?.trim() || !appEnv.SHKEEPER_API_KEY?.trim()) {
        issues.push("SHKeeper payments: set SHKEEPER_URL and SHKEEPER_API_KEY.");
      }
      if (!appEnv.SHKEEPER_WEBHOOK_SECRET?.trim()) {
        issues.push("SHKeeper payments: set SHKEEPER_WEBHOOK_SECRET for callback verification.");
      }
    } else if (envProvider === "nowpayments") {
      if (!appEnv.NOWPAYMENTS_API_KEY?.trim()) {
        issues.push("NOWPayments: set NOWPAYMENTS_API_KEY.");
      }
      if (!appEnv.NOWPAYMENTS_IPN_SECRET?.trim()) {
        issues.push("NOWPayments: set NOWPAYMENTS_IPN_SECRET for IPN verification.");
      }
    } else {
      const walletIssue = validationError(walletCheck);
      if (walletIssue) issues.push(`Live LTC wallet: ${walletIssue}`);
      if (settings.ltcRateMode === "fixed" && !normalizeRateInput(settings.ltcManualRate)) {
        issues.push("Fixed LTC rate: set a valid USD per LTC rate.");
      }
    }
  }
  if (settings.fulfillmentAdapter === "discord_gift") {
    if (!settings.discordAccountToken) {
      issues.push("Discord gift automation: add the Discord account token.");
    }
    if (!SOURCE_ID_RE.test(settings.discordPaymentSourceId)) {
      issues.push("Discord gift automation: select the saved card / payment source.");
    }
    if (!CURRENCY_RE.test(settings.discordPaymentCurrency)) {
      issues.push("Discord gift automation: currency must be a 3-letter code (e.g. usd).");
    }
  }
  if (settings.notificationProvider === "gmail") {
    if (!normalizeGmailAddress(settings.gmailUser)) {
      issues.push("Gmail notifications: add the Gmail address that sends receipts.");
    }
    if (!isValidGmailAppPassword(settings.gmailAppPassword)) {
      issues.push("Gmail notifications: add a 16-character Google app password.");
    }
  }

  const catalogSync = await getCatalogSyncStatus();

  return {
    settings: toValues(),
    ltcWallet: walletCheck.valid
      ? { valid: true, kind: litecoinAddressKindLabel(walletCheck.kind), error: null }
      : { valid: false, kind: null, error: walletCheck.error },
    discordToken: {
      configured: Boolean(settings.discordAccountToken),
      source: tokenSource,
      preview: settings.discordAccountToken
        ? `••••${settings.discordAccountToken.slice(-4)}`
        : null,
    },
    gmail: {
      configured: Boolean(settings.gmailAppPassword),
      source: gmailSecretSource,
    },
    catalogSync,
    discordReady,
    issues,
  };
}
