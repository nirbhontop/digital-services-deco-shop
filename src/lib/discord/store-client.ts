/**
 * Minimal client for Discord's user-account Store API, used by the automatic
 * gift-purchase fulfillment adapter.
 *
 * Endpoint (v9): POST /store/skus/{sku.id}/purchase
 * Docs: https://docs.discord.foundation/resources/store
 *
 * Request body fields we rely on:
 *   payment_source_id  saved payment source (card) on the purchasing account
 *   currency           lower-cased ISO 4217 (usually "usd")
 *   gift               true — buy the collectible as a gift
 *   purchase_token     payment-client UUIDv4, persisted across purchases
 *   load_id            per-attempt UUIDv4, Discord's purchase dedupe id
 * Response: { entitlements: [...], gift_code: "..." }
 *
 * Error responses carry a numeric `code` (e.g. 100056 needs email
 * authorization, 100057 needs payment confirmation / 3DS) along with
 * `message`, optional `payment_id` and optional `adyen_redirect_url`.
 */

export const DEFAULT_DISCORD_API_BASE = "https://discord.com/api/v9";
export const DISCORD_GIFT_URL_PREFIX = "https://discord.com/gifts/";

export type DiscordPurchaseErrorKind =
  | "email_authorization"
  | "payment_confirmation"
  | "rate_limited"
  | "unauthorized"
  | "payment_source"
  | "rejected"
  | "invalid_response"
  | "network";

export class DiscordPurchaseError extends Error {
  readonly kind: DiscordPurchaseErrorKind;
  /** Discord JSON error code (e.g. 100056) when one was returned. */
  readonly code: number | null;
  readonly httpStatus: number | null;
  readonly paymentId: string | null;
  readonly redirectUrl: string | null;
  readonly retryAfterSeconds: number | null;
  /**
   * "rejected" — Discord answered and did not complete the purchase.
   * "unknown"  — no clear answer (timeout, socket drop, 5xx, missing code);
   *              the purchase may have gone through and must be checked before
   *              retrying.
   */
  readonly outcome: "rejected" | "unknown";

  constructor(
    message: string,
    details: {
      kind: DiscordPurchaseErrorKind;
      code?: number | null;
      httpStatus?: number | null;
      paymentId?: string | null;
      redirectUrl?: string | null;
      retryAfterSeconds?: number | null;
      outcome: "rejected" | "unknown";
    },
  ) {
    super(message);
    this.name = "DiscordPurchaseError";
    this.kind = details.kind;
    this.code = details.code ?? null;
    this.httpStatus = details.httpStatus ?? null;
    this.paymentId = details.paymentId ?? null;
    this.redirectUrl = details.redirectUrl ?? null;
    this.retryAfterSeconds = details.retryAfterSeconds ?? null;
    this.outcome = details.outcome;
  }
}

export interface DiscordGiftPurchaseRequest {
  skuId: string;
  paymentSourceId: string;
  purchaseToken: string;
  loadId: string;
  currency: string;
  countryCode?: string;
}

export interface DiscordGiftPurchaseResult {
  giftCode: string;
  giftUrl: string;
  raw: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readNumber(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseJsonSafely(text: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface DiscordStoreClientOptions {
  token: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class DiscordStoreClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: DiscordStoreClientOptions) {
    this.token = options.token.trim();
    this.baseUrl = (options.baseUrl ?? DEFAULT_DISCORD_API_BASE).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 25_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Buys one collectible SKU as a gift and returns its gift link. */
  async purchaseGift(
    request: DiscordGiftPurchaseRequest,
  ): Promise<DiscordGiftPurchaseResult> {
    const url = `${this.baseUrl}/store/skus/${encodeURIComponent(request.skuId)}/purchase`;
    const body: Record<string, unknown> = {
      payment_source_id: request.paymentSourceId,
      currency: request.currency,
      gift: true,
      purchase_token: request.purchaseToken,
      load_id: request.loadId,
    };
    if (request.countryCode) body.country_code = request.countryCode;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    let text = "";
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: this.token,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Discord-Locale": "en-US",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      text = await response.text();
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new DiscordPurchaseError(
        aborted
          ? `Discord purchase request timed out after ${this.timeoutMs} ms. The charge may or may not have completed — check the purchasing account before retrying.`
          : `Network error while contacting Discord: ${error instanceof Error ? error.message : "unknown error"}. The charge may or may not have completed — check the purchasing account before retrying.`,
        { kind: "network", outcome: "unknown" },
      );
    } finally {
      clearTimeout(timer);
    }

    const payload = parseJsonSafely(text);

    if (response.ok && payload) {
      const giftCode = readString(payload, "gift_code");
      if (giftCode) {
        return {
          giftCode,
          giftUrl: `${DISCORD_GIFT_URL_PREFIX}${giftCode}`,
          raw: payload,
        };
      }
      throw new DiscordPurchaseError(
        "Discord accepted the purchase request but did not return a gift_code. Check the purchasing account before retrying.",
        { kind: "invalid_response", httpStatus: response.status, outcome: "unknown" },
      );
    }

    if (response.ok) {
      throw new DiscordPurchaseError(
        "Discord returned an unreadable response to the purchase request. Check the purchasing account before retrying.",
        { kind: "invalid_response", httpStatus: response.status, outcome: "unknown" },
      );
    }

    if (response.status >= 500) {
      throw new DiscordPurchaseError(
        `Discord returned HTTP ${response.status} while purchasing. The charge may or may not have completed — check the purchasing account before retrying.`,
        { kind: "network", httpStatus: response.status, outcome: "unknown" },
      );
    }

    const code = payload ? readNumber(payload, "code") : null;
    const discordMessage = payload ? readString(payload, "message") : null;
    const paymentId = payload ? readString(payload, "payment_id") : null;
    const redirectUrl =
      (payload &&
        (readString(payload, "adyen_redirect_url") ??
          readString(payload, "redirect_url"))) ||
      null;
    const retryAfterSeconds =
      (payload && readNumber(payload, "retry_after")) ??
      (Number.isFinite(Number(response.headers.get("retry-after")))
        ? Number(response.headers.get("retry-after"))
        : null);

    if (code === 100056) {
      throw new DiscordPurchaseError(
        "Discord requires this purchasing account to authorize the payment client (error 100056). A verification email was sent to the account — click its link, then retry the purchase.",
        {
          kind: "email_authorization",
          code,
          httpStatus: response.status,
          paymentId,
          outcome: "rejected",
        },
      );
    }

    if (code === 100057 || code === 100047) {
      throw new DiscordPurchaseError(
        `Discord requires payment confirmation (error ${code})${redirectUrl ? ` — complete verification at ${redirectUrl}` : ""}. After confirming, retry the purchase.`,
        {
          kind: "payment_confirmation",
          code,
          httpStatus: response.status,
          paymentId,
          redirectUrl,
          outcome: "rejected",
        },
      );
    }

    if (response.status === 401) {
      throw new DiscordPurchaseError(
        "Discord rejected the purchasing account token (HTTP 401). Update DISCORD_ACCOUNT_TOKEN.",
        { kind: "unauthorized", code, httpStatus: response.status, outcome: "rejected" },
      );
    }

    if (response.status === 429) {
      throw new DiscordPurchaseError(
        `Discord rate-limited the purchase request${retryAfterSeconds !== null ? ` (retry after ${retryAfterSeconds}s)` : ""}. Wait and retry.`,
        {
          kind: "rate_limited",
          code,
          httpStatus: response.status,
          retryAfterSeconds,
          outcome: "rejected",
        },
      );
    }

    const combined = `${discordMessage ?? "Discord rejected the purchase."}${code !== null ? ` (error ${code})` : ""}`;
    const kind: DiscordPurchaseErrorKind =
      /payment.?source|credit card|billing/i.test(discordMessage ?? "")
        ? "payment_source"
        : "rejected";
    throw new DiscordPurchaseError(combined, {
      kind,
      code,
      httpStatus: response.status,
      paymentId,
      redirectUrl,
      outcome: "rejected",
    });
  }
}
