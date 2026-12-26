import type { PaymentProvider, PaymentQuote } from "./provider";
import type { PaymentProviderName } from "./assets";
import { PaymentProviderError } from "./errors";

/**
 * Routes quote creation through the primary gateway and falls back to the
 * secondary gateway when the primary is unreachable/misconfigured/times out.
 * Input validation errors (bad asset/network) never trigger fallback.
 */
export class FallbackPaymentProvider implements PaymentProvider {
  readonly name: PaymentProviderName;
  readonly mode: "sandbox" | "live";

  constructor(
    private readonly primary: PaymentProvider,
    private readonly fallback: PaymentProvider,
  ) {
    this.name = primary.name;
    this.mode = primary.mode;
  }

  supports(asset: string, network: string): boolean {
    return this.primary.supports(asset, network) || this.fallback.supports(asset, network);
  }

  async createQuote(input: Parameters<PaymentProvider["createQuote"]>[0]): Promise<PaymentQuote> {
    try {
      return await this.primary.createQuote(input);
    } catch (error) {
      if (error instanceof PaymentProviderError) {
        const noFallback =
          error.status === 400 ||
          error.status === 409 ||
          error.code === "INVALID_ASSET" ||
          error.code === "INVALID_NETWORK" ||
          error.code === "INVALID_ASSET_NETWORK_PAIR" ||
          error.code === "UNSUPPORTED_ASSET_NETWORK";
        if (noFallback) throw error;
      }
      console.warn(
        `[payment] primary provider "${this.primary.name}" failed; falling back to "${this.fallback.name}":`,
        error instanceof Error ? error.message : error,
      );
      return this.fallback.createQuote(input);
    }
  }

  async createDepositAddress(
    input: Parameters<PaymentProvider["createDepositAddress"]>[0],
  ): Promise<string> {
    if (input.quote?.depositAddress) return input.quote.depositAddress;
    if (input.quote?.provider === this.fallback.name) {
      return this.fallback.createDepositAddress(input);
    }
    return this.primary.createDepositAddress(input);
  }
}
