export interface PaymentQuote {
  usdCents: number;
  /** Exact LTC amount in fixed 8-decimal format. */
  ltcAmount: string;
  /** USD per 1 LTC, e.g. "120.00". */
  rateUsdPerLtc: string;
  expiresAt: Date;
}

export interface CreateQuoteInput {
  usdCents: number;
  ttlMinutes: number;
  now?: Date;
}

export interface CreateDepositAddressInput {
  orderNumber: string;
}

/**
 * Abstraction over whoever supplies LTC quotes and unique deposit addresses.
 * The built-in implementation is a local sandbox; a live provider can be
 * swapped in without touching checkout, webhook, or order code.
 */
export interface PaymentProvider {
  readonly name: string;
  readonly mode: "sandbox" | "live";
  createQuote(input: CreateQuoteInput): Promise<PaymentQuote>;
  createDepositAddress(input: CreateDepositAddressInput): Promise<string>;
}
