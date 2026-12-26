import type {
  DiscordAccountInfoDTO,
  DiscordPaymentSourceDTO,
} from "../types";

/**
 * Read-only helpers for verifying the purchasing Discord account in
 * Admin → Settings: fetch the account profile and its saved billing payment
 * sources (cards) so the operator can pick the one purchases should charge.
 *
 * The account token is only ever sent to Discord; it is never returned or
 * logged here.
 */

export class DiscordAccountError extends Error {
  readonly httpStatus: number | null;
  readonly code: number | null;

  constructor(message: string, details: { httpStatus?: number | null; code?: number | null } = {}) {
    super(message);
    this.name = "DiscordAccountError";
    this.httpStatus = details.httpStatus ?? null;
    this.code = details.code ?? null;
  }
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function readString(source: UnknownRecord | null, key: string): string | null {
  if (!source) return null;
  const value = source[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readInt(source: UnknownRecord | null, keys: readonly string[]): number | null {
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
    if (typeof value === "string" && /^\d{1,6}$/.test(value.trim())) {
      return Number(value);
    }
  }
  return null;
}

export interface DiscordAccountClientOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function discordGetJson(
  token: string,
  baseUrl: string,
  path: string,
  options: DiscordAccountClientOptions,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const url = `${baseUrl.trim().replace(/\/+$/, "")}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  let text = "";
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: token.trim(),
        Accept: "application/json",
        "X-Discord-Locale": "en-US",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    text = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new DiscordAccountError(
        `Discord did not respond within ${timeoutMs} ms. Check the connection and try again.`,
      );
    }
    throw new DiscordAccountError(
      `Could not reach Discord: ${error instanceof Error ? error.message : "network error"}.`,
    );
  } finally {
    clearTimeout(timer);
  }

  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }
  const record = asRecord(payload);

  if (!response.ok) {
    const message = readString(record, "message");
    const code = readInt(record, ["code"]);
    if (response.status === 401) {
      throw new DiscordAccountError(
        "Discord rejected the account token (HTTP 401). Copy a fresh token from the logged-in purchasing account and try again.",
        { httpStatus: 401, code },
      );
    }
    if (response.status === 429) {
      throw new DiscordAccountError(
        "Discord rate-limited the account check (HTTP 429). Wait a moment and try again.",
        { httpStatus: 429, code },
      );
    }
    throw new DiscordAccountError(
      `Discord returned HTTP ${response.status}${message ? `: ${message}` : ""}${code !== null ? ` (error ${code})` : ""}.`,
      { httpStatus: response.status, code },
    );
  }
  if (payload === null) {
    throw new DiscordAccountError(
      "Discord returned an unreadable response. Check the API base URL and try again.",
      { httpStatus: response.status },
    );
  }
  return payload;
}

/** Validates the account token and returns the purchasing account profile. */
export async function getDiscordAccount(
  token: string,
  baseUrl: string,
  options: DiscordAccountClientOptions = {},
): Promise<DiscordAccountInfoDTO> {
  const payload = await discordGetJson(token, baseUrl, "/users/@me", options);
  const record = asRecord(payload);
  const id = readString(record, "id");
  const username = readString(record, "username");
  if (!id || !username) {
    throw new DiscordAccountError(
      "Discord returned an unexpected account payload.",
    );
  }
  return {
    id,
    username,
    globalName: readString(record, "global_name"),
  };
}

const TYPE_LABELS: Record<number, string> = {
  1: "Card",
  2: "PayPal",
};

function formatPaymentSource(record: UnknownRecord, id: string): DiscordPaymentSourceDTO {
  const type = readInt(record, ["type"]);
  const rawBrand = readString(record, "brand");
  const brand = rawBrand
    ? rawBrand.charAt(0).toUpperCase() + rawBrand.slice(1)
    : null;
  const last4 = (
    readString(record, "last_4") ??
    readString(record, "last4") ??
    ""
  ).replace(/\D/g, "").slice(-4) || null;
  const expMonth = readInt(record, ["expires_month", "exp_month", "expiry_month"]);
  const expYear = readInt(record, ["expires_year", "exp_year", "expiry_year"]);
  const base =
    brand ??
    (type !== null ? (TYPE_LABELS[type] ?? `Payment source (type ${type})`) : "Payment source");
  const parts = [base];
  if (last4) parts.push(`•••• ${last4}`);
  if (expMonth && expYear) {
    parts.push(`exp ${String(expMonth).padStart(2, "0")}/${expYear}`);
  }
  return {
    id,
    type,
    brand,
    last4,
    expMonth,
    expYear,
    isDefault: record.default === true || record.default === "true",
    invalid: record.invalid === true,
    label: parts.join(" · "),
  };
}

/** Lists saved payment sources (cards) on the purchasing Discord account. */
export async function listDiscordPaymentSources(
  token: string,
  baseUrl: string,
  options: DiscordAccountClientOptions = {},
): Promise<DiscordPaymentSourceDTO[]> {
  const payload = await discordGetJson(
    token,
    baseUrl,
    "/users/@me/billing/payment-sources",
    options,
  );
  if (!Array.isArray(payload)) {
    throw new DiscordAccountError(
      "Discord returned an unexpected payment-source list.",
    );
  }
  const sources: DiscordPaymentSourceDTO[] = [];
  for (const entry of payload) {
    const record = asRecord(entry);
    const id = readString(record, "id");
    if (!record || !id) continue;
    sources.push(formatPaymentSource(record, id));
  }
  // Default source first, then card brand order as returned by Discord.
  return sources.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}
