import type { AppEnv } from "../env";
import {
  computeExpectedLtcSats,
  generateSandboxLtcAddress,
  satsToLtc,
} from "../ltc";
import type { PaymentAsset, PaymentNetwork } from "./assets";
import type {
  CreateDepositAddressInput,
  CreateQuoteInput,
  PaymentProvider,
  PaymentQuote,
} from "./provider";

/**
 * Sandbox payment provider for local development and tests.
 *
 * - Quotes use the fixed rate from MOCK_LTC_USD_RATE (no live exchange API).
 * - Deposit addresses are unique, checksummed Litecoin testnet bech32
 *   addresses (tltc1q…). They are not controlled by any real wallet.
 * - Incoming payments are delivered to POST /api/webhooks/ltc, or simulated
 *   through the sandbox helper on the order page.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock" as const;
  readonly mode = "sandbox" as const;
  private readonly rateUsdPerLtc: string;

  constructor(env: AppEnv) {
    this.rateUsdPerLtc = Number(env.MOCK_LTC_USD_RATE).toFixed(2);
  }

  supports(asset: string, network: string): boolean {
    return asset.toUpperCase() === "LTC" && network.toUpperCase() === "LTC";
  }

  async createQuote(input: CreateQuoteInput): Promise<PaymentQuote> {
    const asset: PaymentAsset = "LTC";
    const network: PaymentNetwork = "LTC";
    if (
      (input.asset && input.asset !== asset) ||
      (input.network && input.network !== network)
    ) {
      throw new Error("MockPaymentProvider only supports LTC/LTC");
    }
    const sats = computeExpectedLtcSats(input.usdCents, this.rateUsdPerLtc);
    const start = input.now ?? new Date();
    return {
      usdCents: input.usdCents,
      ltcAmount: satsToLtc(sats),
      rateUsdPerLtc: this.rateUsdPerLtc,
      expiresAt: new Date(start.getTime() + input.ttlMinutes * 60_000),
      provider: "mock",
      asset,
      network,
    };
  }

  async createDepositAddress(
    _input: CreateDepositAddressInput,
  ): Promise<string> {
    return generateSandboxLtcAddress();
  }
}
