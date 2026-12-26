import { PaymentProviderError } from "./errors";
import {
  normalizeCryptoAmount,
  normalizeFiatRate,
  supportedPairsForProvider,
  validateAssetNetwork,
} from "./assets";
import type {
  CreateDepositAddressInput,
  CreateQuoteInput,
  PaymentProvider,
  PaymentQuote,
} from "./provider";

export interface NowPaymentsProviderOptions {
  apiKey: string;
  apiUrl?: string;
  ipnUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface NowPaymentsPaymentResponse {
  payment_id?: unknown;
  payment_status?: unknown;
  pay_address?: unknown;
  price_amount?: unknown;
  price_currency?: unknown;
  pay_amount?: unknown;
  pay_currency?: unknown;
  order_id?: unknown;
  [key: string]: unknown;
}

/**
 * NOWPayments hosted gateway provider (fallback rail). API: POST /v1/payment
 * with x-api-key. Amounts are quoted by NOWPayments and the deposit address +
 * payment_id are returned in the same response; no local node is required.
 */
export class NowPaymentsProvider implements PaymentProvider {
  readonly name = "nowpayments" as const;
  readonly mode = "live" as const;
  private readonly apiKey: string;
  private readonly apiUrl: string;
  private readonly ipnUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: NowPaymentsProviderOptions) {
    if (!options.apiKey?.trim()) {
      throw new PaymentProviderError(
        503,
        "NOWPAYMENTS_NOT_CONFIGURED",
        "NOWPAYMENTS_API_KEY is not configured.",
      );
    }
    this.apiKey = options.apiKey.trim();
    this.apiUrl = (options.apiUrl?.trim() || "https://api.nowpayments.io/v1").replace(/\/+$/, "");
    this.ipnUrl = options.ipnUrl?.trim() || undefined;
    this.timeoutMs = Math.min(120_000, Math.max(1000, options.timeoutMs ?? 20_000));
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  supports(asset: string, network: string): boolean {
    return supportedPairsForProvider("nowpayments").some(
      (pair) =>
        pair.asset === asset.toUpperCase() &&
        pair.network === network.toUpperCase(),
    );
  }

  async createQuote(input: CreateQuoteInput): Promise<PaymentQuote> {
    const assetCheck = validateAssetNetwork(
      input.asset ?? "LTC",
      input.network ?? "LTC",
      "nowpayments",
    );
    if (!assetCheck.ok) {
      throw new PaymentProviderError(
        assetCheck.code === "UNSUPPORTED_ASSET_NETWORK" ? 409 : 400,
        assetCheck.code,
        assetCheck.message,
      );
    }
    const pair = assetCheck.pair;
    const usdAmount = (input.usdCents / 100).toFixed(2);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const body: Record<string, unknown> = {
        price_amount: Number(usdAmount),
        price_currency: "usd",
        pay_currency: pair.nowpaymentsCode,
        order_id: input.orderNumber ?? `qv-${Date.now()}`,
        order_description: `Decor Vault order ${input.orderNumber ?? ""}`.trim(),
      };
      if (this.ipnUrl) body.ipn_callback_url = this.ipnUrl;
      const response = await this.fetchImpl(`${this.apiUrl}/payment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": this.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as
        | NowPaymentsPaymentResponse
        | null;
      if (!response.ok) {
        const code =
          response.status === 401 || response.status === 403
            ? "NOWPAYMENTS_AUTH_FAILED"
            : "NOWPAYMENTS_QUOTE_FAILED";
        throw new PaymentProviderError(
          response.status >= 400 && response.status < 500 ? 502 : 503,
          code,
          `NOWPayments payment creation failed (HTTP ${response.status}).`,
        );
      }
      if (!payload) {
        throw new PaymentProviderError(
          502,
          "NOWPAYMENTS_BAD_RESPONSE",
          "NOWPayments returned an empty response.",
        );
      }
      const wallet =
        typeof payload.pay_address === "string" ? payload.pay_address.trim() : "";
      const amount = normalizeCryptoAmount(payload.pay_amount, 8);
      const paymentId =
        typeof payload.payment_id === "string" || typeof payload.payment_id === "number"
          ? String(payload.payment_id)
          : "";
      if (!wallet || !amount || !paymentId) {
        throw new PaymentProviderError(
          502,
          "NOWPAYMENTS_BAD_RESPONSE",
          "NOWPayments response is missing payment_id, pay_address or pay_amount.",
        );
      }
      const priceNumber =
        typeof payload.price_amount === "number"
          ? payload.price_amount
          : Number(String(payload.price_amount ?? usdAmount));
      const amountNumber = Number(amount);
      const derivedRate =
        Number.isFinite(priceNumber) && priceNumber > 0 && amountNumber > 0
          ? priceNumber / amountNumber
          : input.usdCents / 100 / amountNumber;
      const rate = normalizeFiatRate(derivedRate);
      if (!rate) {
        throw new PaymentProviderError(
          502,
          "NOWPAYMENTS_BAD_RESPONSE",
          "Could not derive a USD rate from the NOWPayments quote.",
        );
      }
      const start = input.now ?? new Date();
      return {
        usdCents: input.usdCents,
        ltcAmount: amount,
        rateUsdPerLtc: rate,
        expiresAt: new Date(start.getTime() + input.ttlMinutes * 60_000),
        provider: "nowpayments",
        asset: pair.asset,
        network: pair.network,
        depositAddress: wallet,
        providerPaymentId: paymentId,
      };
    } catch (error) {
      if (error instanceof PaymentProviderError) throw error;
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new PaymentProviderError(
        aborted ? 504 : 503,
        aborted ? "NOWPAYMENTS_TIMEOUT" : "NOWPAYMENTS_UNREACHABLE",
        aborted
          ? "NOWPayments timed out while creating the payment."
          : "Could not reach the NOWPayments API.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async createDepositAddress(input: CreateDepositAddressInput): Promise<string> {
    if (input.quote?.depositAddress) return input.quote.depositAddress;
    throw new PaymentProviderError(
      502,
      "NOWPAYMENTS_NO_ADDRESS",
      "NOWPayments did not return a pay_address for this quote.",
    );
  }
}
