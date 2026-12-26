import type { PaymentAsset, PaymentNetwork, PaymentProviderName } from "./assets";

export interface PaymentQuote {
  usdCents: number;
  /** Crypto amount owed, fixed 8-decimal string (legacy field name kept). */
  ltcAmount: string;
  /** Fiat USD per 1 unit of the selected asset, fixed 2 decimals. */
  rateUsdPerLtc: string;
  expiresAt: Date;
  /** Provider that produced this quote (explicit, even when fallback fires). */
  provider?: PaymentProviderName;
  asset?: PaymentAsset;
  network?: PaymentNetwork;
  /** Providers whose quote response already includes the deposit address. */
  depositAddress?: string;
  /** Provider-side payment/invoice id for callbacks and support. */
  providerPaymentId?: string;
}

export interface CreateQuoteInput {
  usdCents: number;
  ttlMinutes: number;
  now?: Date;
  /** Merchant order number used as provider external_id/order_id. */
  orderNumber?: string;
  asset?: PaymentAsset;
  network?: PaymentNetwork;
}

export interface CreateDepositAddressInput {
  orderNumber: string;
  asset?: PaymentAsset;
  network?: PaymentNetwork;
  quote?: PaymentQuote;
}

/**
 * Abstraction over whoever supplies payment quotes and deposit addresses.
 * Implementations: MockPaymentProvider (sandbox LTC), LivePaymentProvider
 * (legacy direct LTC wallet watcher), SHKeeperPaymentProvider and
 * NowPaymentsProvider. Fallback routing is composed around these.
 */
export interface PaymentProvider {
  readonly name: PaymentProviderName;
  readonly mode: "sandbox" | "live";
  createQuote(input: CreateQuoteInput): Promise<PaymentQuote>;
  createDepositAddress(input: CreateDepositAddressInput): Promise<string>;
  supports(asset: string, network: string): boolean;
}
