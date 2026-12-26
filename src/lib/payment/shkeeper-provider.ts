import { PaymentProviderError } from "./errors";
import {
  normalizeCryptoAmount,
  normalizeFiatRate,
  pairForAssetNetwork,
  supportedPairsForProvider,
  validateAssetNetwork,
  type AssetNetworkPair,
  type PaymentAsset,
  type PaymentNetwork,
} from "./assets";
import type {
  CreateDepositAddressInput,
  CreateQuoteInput,
  PaymentProvider,
  PaymentQuote,
} from "./provider";

export interface ShkeeperProviderOptions {
  baseUrl: string;
  apiKey: string;
  webhookUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ShkeeperPaymentResponse {
  status?: unknown;
  message?: unknown;
  amount?: unknown;
  exchange_rate?: unknown;
  wallet?: unknown;
  display_name?: unknown;
  id?: unknown;
  external_id?: unknown;
}

/**
 * Self-hosted SHKeeper gateway provider (0% commission). Only remote RPCs are
 * made to SHKEEPER_URL; no local blockchain nodes run in this process.
 * API: POST /api/v1/{crypto}/payment_request with X-Shkeeper-Api-Key header.
 */
export class ShkeeperPaymentProvider implements PaymentProvider {
  readonly name = "shkeeper" as const;
  readonly mode = "live" as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly webhookUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ShkeeperProviderOptions) {
    if (!options.baseUrl?.trim()) {
      throw new PaymentProviderError(
        503,
        "SHKEEPER_NOT_CONFIGURED",
        "SHKEEPER_URL is not configured.",
      );
    }
    if (!options.apiKey?.trim()) {
      throw new PaymentProviderError(
        503,
        "SHKEEPER_NOT_CONFIGURED",
        "SHKEEPER_API_KEY is not configured.",
      );
    }
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.apiKey = options.apiKey.trim();
    this.webhookUrl = options.webhookUrl?.trim() || undefined;
    this.timeoutMs = Math.min(120_000, Math.max(1000, options.timeoutMs ?? 20_000));
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  supports(asset: string, network: string): boolean {
    return supportedPairsForProvider("shkeeper").some(
      (pair) =>
        pair.asset === asset.toUpperCase() &&
        pair.network === network.toUpperCase(),
    );
  }

  async createQuote(input: CreateQuoteInput): Promise<PaymentQuote> {
    const assetCheck = validateAssetNetwork(
      input.asset ?? "LTC",
      input.network ?? "LTC",
      "shkeeper",
    );
    if (!assetCheck.ok) {
      throw new PaymentProviderError(
        assetCheck.code === "UNSUPPORTED_ASSET_NETWORK" ? 409 : 400,
        assetCheck.code,
        assetCheck.message,
      );
    }
    const pair = assetCheck.pair;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/v1/${encodeURIComponent(pair.shkeeperCode)}/payment_request`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Shkeeper-Api-Key": this.apiKey,
          },
          body: JSON.stringify({
            external_id: input.orderNumber ?? `qv-${Date.now()}`,
            fiat: "USD",
            amount: (input.usdCents / 100).toFixed(2),
            callback_url:
              this.webhookUrl ?? "https://localhost/api/webhooks/shkeeper",
          }),
          signal: controller.signal,
        },
      );
      const payload = (await response.json().catch(() => null)) as
        | ShkeeperPaymentResponse
        | null;
      if (!response.ok) {
        const code = response.status === 401 || response.status === 403
          ? "SHKEEPER_AUTH_FAILED"
          : "SHKEEPER_QUOTE_FAILED";
        throw new PaymentProviderError(
          response.status >= 400 && response.status < 500 ? 502 : 503,
          code,
          `SHKeeper payment_request failed (HTTP ${response.status}).`,
        );
      }
      if (!payload) {
        throw new PaymentProviderError(502, "SHKEEPER_BAD_RESPONSE", "SHKeeper returned an empty response.");
      }
      // SHKeeper reports auth/availability errors as HTTP 200 with status:"error".
      if (payload.status === "error") {
        const detail =
          typeof (payload as { message?: unknown }).message === "string"
            ? (payload as { message: string }).message
            : "SHKeeper rejected the payment request.";
        const authIssue = /api key|api_key|auth/i.test(detail);
        throw new PaymentProviderError(
          authIssue ? 502 : 503,
          authIssue ? "SHKEEPER_AUTH_FAILED" : "SHKEEPER_QUOTE_FAILED",
          `SHKeeper: ${detail}`,
        );
      }
      const wallet = typeof payload.wallet === "string" ? payload.wallet.trim() : "";
      const amount = normalizeCryptoAmount(payload.amount, 8);
      const rate = normalizeFiatRate(payload.exchange_rate);
      if (!wallet || !amount || !rate) {
        throw new PaymentProviderError(
          502,
          "SHKEEPER_BAD_RESPONSE",
          "SHKeeper response is missing wallet, amount or exchange_rate.",
        );
      }
      const start = input.now ?? new Date();
      const providerPaymentId =
        typeof payload.id === "string" || typeof payload.id === "number"
          ? String(payload.id)
          : typeof payload.external_id === "string" || typeof payload.external_id === "number"
            ? String(payload.external_id)
            : input.orderNumber;
      return {
        usdCents: input.usdCents,
        ltcAmount: amount,
        rateUsdPerLtc: rate,
        expiresAt: new Date(start.getTime() + input.ttlMinutes * 60_000),
        provider: "shkeeper",
        asset: pair.asset,
        network: pair.network,
        depositAddress: wallet,
        providerPaymentId,
      };
    } catch (error) {
      if (error instanceof PaymentProviderError) throw error;
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new PaymentProviderError(
        aborted ? 504 : 503,
        aborted ? "SHKEEPER_TIMEOUT" : "SHKEEPER_UNREACHABLE",
        aborted
          ? "SHKeeper timed out while creating the payment request."
          : `Could not reach SHKeeper at ${this.baseUrl}.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async createDepositAddress(input: CreateDepositAddressInput): Promise<string> {
    if (input.quote?.depositAddress) return input.quote.depositAddress;
    const pair = pairForAssetNetwork(
      input.asset ?? "LTC",
      input.network ?? "LTC",
    );
    if (!pair) {
      throw new PaymentProviderError(
        400,
        "INVALID_ASSET_NETWORK_PAIR",
        "Deposit address asset/network pair is invalid.",
      );
    }
    throw new PaymentProviderError(
      502,
      "SHKEEPER_NO_ADDRESS",
      "SHKeeper did not return a deposit wallet for this quote.",
    );
  }
}

export type { AssetNetworkPair, PaymentAsset, PaymentNetwork };
