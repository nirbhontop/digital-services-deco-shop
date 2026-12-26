import { getEnv } from "../env";
import { getRuntimeSettings } from "../settings";
import { LivePaymentProvider } from "./live-provider";
import { MockPaymentProvider } from "./mock-provider";
import type { PaymentProvider } from "./provider";

/**
 * Returns the configured payment provider. Admin → Settings overrides
 * PAYMENT_PROVIDER from .env when a choice has been saved:
 * - "sandbox" → MockPaymentProvider (unique tltc1 testnet addresses, fixed rate)
 * - "live"    → LivePaymentProvider (operator's real LTC wallet, live/fixed rate)
 */
export async function getPaymentProvider(): Promise<PaymentProvider> {
  const settings = await getRuntimeSettings();
  if (settings.paymentMode === "live") {
    return new LivePaymentProvider(settings);
  }
  return new MockPaymentProvider(getEnv());
}
