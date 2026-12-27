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
import {
  extractEmailAddress,
  isValidSmtpPort,
  isValidSmtpUser,
  normalizeSmtpFrom,
  normalizeSmtpHost,
  resolveSmtpFrom,
} from "./smtp";
import type {
  AdminSettingsDTO,
  AdminSettingsValues,
  FulfillmentAdapterSetting,
  LtcRateMode,
  NotificationProviderSetting,
  PaymentMode,
} from "./types";

/**
 * Server-side runtime settings for checkout, fulfillment mode and buyer
 * notifications. Saved as one JSON row in AppSetting
 * (`shop.runtime_settings_v1`) and layered over the .env defaults, so the
 * operator can configure the shop from /admin/settings without editing files
 * or restarting the server.
 *
 * Gmail app passwords and SMTP passwords are stored AES-256-GCM encrypted and
 * never returned to the browser (only "configured / source" markers).
 */

export const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";
export const DEFAULT_ESPLORA_URL = "https://litecoinspace.org/api";

export interface RuntimeSettings {
  paymentMode: PaymentMode;
  ltcWalletAddress: string;
  ltcRateMode: LtcRateMode;
  ltcManualRate: string;
  ltcRateMarginPercent: string;
  ltcRateUrl: string;
  ltcEsploraUrl: string;
  fulfillmentAdapter: FulfillmentAdapterSetting;
  notificationProvider: NotificationProviderSetting;
  gmailUser: string;
  /** Decrypted, server-only Google app password. Never include in API responses. */
  gmailAppPassword: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  /** Decrypted, server-only SMTP/mailbox password. Never include in API responses. */
  smtpPassword: string;
  smtpFrom: string;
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
    // Legacy "discord_gift" values map to the MEmu worker queue.
    fulfillmentAdapter: z
      .enum(["manual_queue", "memu_worker", "discord_gift"])
      .optional()
      .transform((value) =>
        value === "discord_gift" ? ("memu_worker" as const) : value,
      ),
    notificationProvider: z.enum(["console", "gmail", "smtp"]).optional(),
    gmailUser: z.string().max(254).optional(),
    // Encrypted Google app password. Empty string = explicitly cleared.
    gmailAppPasswordEnc: z.string().max(4000).optional(),
    smtpHost: z.string().max(253).optional(),
    smtpPort: z.number().int().min(1).max(65_535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().max(254).optional(),
    smtpFrom: z.string().max(320).optional(),
    // Encrypted SMTP/mailbox password. Empty string = explicitly cleared.
    smtpPasswordEnc: z.string().max(4000).optional(),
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
  notificationProvider?: NotificationProviderSetting;
  gmailUser?: string;
  gmailAppPassword?: string;
  clearGmailAppPassword?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpFrom?: string;
  smtpPassword?: string;
  clearSmtpPassword?: boolean;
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
      env.FULFILLMENT_ADAPTER === "discord_gift" ||
      env.FULFILLMENT_ADAPTER === "memu_worker"
        ? "memu_worker"
        : "manual_queue",
    notificationProvider: env.NOTIFICATION_PROVIDER,
    gmailUser: env.GMAIL_USER?.trim().toLowerCase() ?? "",
    gmailAppPassword: normalizeGmailAppPassword(env.GMAIL_APP_PASSWORD ?? ""),
    smtpHost: env.SMTP_HOST?.trim().toLowerCase() ?? "",
    smtpPort: env.SMTP_PORT ?? 587,
    smtpSecure: env.SMTP_SECURE === "true",
    smtpUser: env.SMTP_USER?.trim() ?? "",
    smtpPassword: env.SMTP_PASSWORD?.trim() ?? "",
    smtpFrom: env.SMTP_FROM?.trim() ?? "",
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
    notificationProvider: stored.notificationProvider ?? env.notificationProvider,
    gmailUser: stored.gmailUser ?? env.gmailUser,
    gmailAppPassword:
      stored.gmailAppPasswordEnc !== undefined
        ? decryptStoredValue(stored.gmailAppPasswordEnc, "Gmail app password")
        : env.gmailAppPassword,
    smtpHost: stored.smtpHost ?? env.smtpHost,
    smtpPort: stored.smtpPort ?? env.smtpPort,
    smtpSecure: stored.smtpSecure ?? env.smtpSecure,
    smtpUser: stored.smtpUser ?? env.smtpUser,
    smtpPassword:
      stored.smtpPasswordEnc !== undefined
        ? decryptStoredValue(stored.smtpPasswordEnc, "SMTP password")
        : env.smtpPassword,
    smtpFrom: stored.smtpFrom ?? env.smtpFrom,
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

  if (input.smtpHost !== undefined) {
    const trimmed = input.smtpHost.trim();
    if (trimmed === "") {
      nextStored.smtpHost = "";
      nextEffective.smtpHost = "";
    } else {
      const normalized = normalizeSmtpHost(trimmed);
      if (!normalized) {
        details.smtpHost = "Enter a valid SMTP hostname like smtp.hostinger.com.";
      } else {
        nextStored.smtpHost = normalized;
        nextEffective.smtpHost = normalized;
      }
    }
  }

  if (input.smtpPort !== undefined) {
    if (!isValidSmtpPort(input.smtpPort)) {
      details.smtpPort = "SMTP port must be between 1 and 65535.";
    } else {
      nextStored.smtpPort = input.smtpPort;
      nextEffective.smtpPort = input.smtpPort;
    }
  }

  if (input.smtpSecure !== undefined) {
    nextStored.smtpSecure = input.smtpSecure;
    nextEffective.smtpSecure = input.smtpSecure;
  }

  if (input.smtpUser !== undefined) {
    const trimmed = input.smtpUser.trim();
    if (trimmed === "") {
      nextStored.smtpUser = "";
      nextEffective.smtpUser = "";
    } else if (!isValidSmtpUser(trimmed)) {
      details.smtpUser =
        "Use the full Hostinger email address (no spaces) as the SMTP username.";
    } else {
      nextStored.smtpUser = trimmed;
      nextEffective.smtpUser = trimmed;
    }
  }

  if (input.smtpFrom !== undefined) {
    const normalized = normalizeSmtpFrom(input.smtpFrom);
    if (normalized === null) {
      details.smtpFrom =
        'Enter a valid From header like "Decor Vault" <no-reply@yourdomain.com>, or leave empty.';
    } else {
      nextStored.smtpFrom = normalized;
      nextEffective.smtpFrom = normalized;
    }
  }

  if (input.clearSmtpPassword === true) {
    nextStored.smtpPasswordEnc = "";
    nextEffective.smtpPassword = "";
  } else if (input.smtpPassword !== undefined) {
    const password = input.smtpPassword.trim();
    if (password !== "") {
      if (password.length > 512) {
        details.smtpPassword = "SMTP password is too long.";
      } else {
        nextStored.smtpPasswordEnc = encryptSecret(password);
        nextEffective.smtpPassword = password;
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
    if (nextEffective.notificationProvider === "smtp") {
      if (!normalizeSmtpHost(nextEffective.smtpHost)) {
        details.smtpHost =
          "Hostinger SMTP needs the server host smtp.hostinger.com.";
      }
      if (!isValidSmtpPort(nextEffective.smtpPort)) {
        details.smtpPort = "SMTP port must be between 1 and 65535.";
      }
      if (!isValidSmtpUser(nextEffective.smtpUser)) {
        details.smtpUser =
          "Enter the Hostinger mailbox email address used as the SMTP username.";
      }
      if (!nextEffective.smtpPassword) {
        details.smtpPassword =
          "Enter the Hostinger mailbox password (or 16-character app password).";
      }
      const from = normalizeSmtpFrom(nextEffective.smtpFrom);
      if (from === null) {
        details.smtpFrom =
          'Enter a valid From header like "Decor Vault" <no-reply@yourdomain.com>, or leave empty.';
      } else {
        const resolvedFrom = resolveSmtpFrom(from, nextEffective.smtpUser);
        if (!extractEmailAddress(resolvedFrom)) {
          details.smtpFrom ||= "SMTP_FROM must contain a valid sender email address.";
        }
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
    notificationProvider: settings.notificationProvider,
    gmailUser: settings.gmailUser,
    smtpHost: settings.smtpHost,
    smtpPort: settings.smtpPort,
    smtpSecure: settings.smtpSecure,
    smtpUser: settings.smtpUser,
    smtpFrom: settings.smtpFrom,
  });

  const gmailSecretSource: "saved" | "environment" | "none" =
    stored.gmailAppPasswordEnc !== undefined
      ? settings.gmailAppPassword
        ? "saved"
        : "none"
      : env.gmailAppPassword
        ? "environment"
        : "none";
  const smtpSecretSource: "saved" | "environment" | "none" =
    stored.smtpPasswordEnc !== undefined
      ? settings.smtpPassword
        ? "saved"
        : "none"
      : env.smtpPassword
        ? "environment"
        : "none";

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
  if (settings.notificationProvider === "gmail") {
    if (!normalizeGmailAddress(settings.gmailUser)) {
      issues.push("Gmail notifications: add the Gmail address that sends receipts.");
    }
    if (!isValidGmailAppPassword(settings.gmailAppPassword)) {
      issues.push("Gmail notifications: add a 16-character Google app password.");
    }
  }
  if (settings.notificationProvider === "smtp") {
    if (!normalizeSmtpHost(settings.smtpHost)) {
      issues.push("Hostinger SMTP: set the server host to smtp.hostinger.com.");
    }
    if (!isValidSmtpPort(settings.smtpPort)) {
      issues.push("Hostinger SMTP: set a valid port (465 SSL/TLS or 587 STARTTLS).");
    }
    if (!isValidSmtpUser(settings.smtpUser)) {
      issues.push("Hostinger SMTP: add the full mailbox email address as the username.");
    }
    if (!settings.smtpPassword) {
      issues.push("Hostinger SMTP: add the mailbox password (or app password).");
    }
  }

  const catalogSync = await getCatalogSyncStatus();

  return {
    settings: toValues(),
    ltcWallet: walletCheck.valid
      ? { valid: true, kind: litecoinAddressKindLabel(walletCheck.kind), error: null }
      : { valid: false, kind: null, error: walletCheck.error },
    gmail: {
      configured: Boolean(settings.gmailAppPassword),
      source: gmailSecretSource,
    },
    smtp: {
      configured: Boolean(settings.smtpPassword),
      source: smtpSecretSource,
    },
    catalogSync,
    issues,
  };
}
