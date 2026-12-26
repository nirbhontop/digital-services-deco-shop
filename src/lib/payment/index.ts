import { getEnv, type AppEnv } from "../env";
import { getRuntimeSettings, type RuntimeSettings } from "../settings";
import {
  ASSET_NETWORKS,
  supportedPairsForProvider,
  type AssetNetworkPair,
  type PaymentProviderName,
} from "./assets";
import { PaymentProviderError } from "./errors";
import { FallbackPaymentProvider } from "./fallback-provider";
import { LivePaymentProvider } from "./live-provider";
import { MockPaymentProvider } from "./mock-provider";
import { NowPaymentsProvider } from "./nowpayments-provider";
import type { PaymentProvider } from "./provider";
import { ShkeeperPaymentProvider } from "./shkeeper-provider";

/** The primary rail for live checkout: env PAYMENT_PROVIDER (legacy default live). */
export function activeGatewayName(env: AppEnv): Exclude<PaymentProviderName, "mock"> {
  if (env.PAYMENT_PROVIDER === "shkeeper" || env.PAYMENT_PROVIDER === "nowpayments") {
    return env.PAYMENT_PROVIDER;
  }
  return "live";
}

function buildProvider(name: Exclude<PaymentProviderName, "mock">, env: AppEnv, settings: RuntimeSettings): PaymentProvider {
  if (name === "shkeeper") {
    return new ShkeeperPaymentProvider({
      baseUrl: env.SHKEEPER_URL?.trim() ?? "",
      apiKey: env.SHKEEPER_API_KEY?.trim() ?? "",
      webhookUrl: `${env.APP_URL.replace(/\/+$/, "")}/api/webhooks/shkeeper`,
      timeoutMs: env.SHKEEPER_TIMEOUT_MS,
    });
  }
  if (name === "nowpayments") {
    return new NowPaymentsProvider({
      apiKey: env.NOWPAYMENTS_API_KEY?.trim() ?? "",
      apiUrl: env.NOWPAYMENTS_API_URL?.trim() || undefined,
      ipnUrl:
        env.NOWPAYMENTS_IPN_URL?.trim() ||
        `${env.APP_URL.replace(/\/+$/, "")}/api/webhooks/nowpayments`,
      timeoutMs: env.NOWPAYMENTS_TIMEOUT_MS,
    });
  }
  return new LivePaymentProvider(settings);
}

/**
 * Returns the configured payment provider:
 * - runtime paymentMode "sandbox" -> MockPaymentProvider (unique tltc1… testnet)
 * - runtime paymentMode "live" -> env PAYMENT_PROVIDER:
 *     - "shkeeper"    -> SHKeeper gateway (self-hosted, 0% commission)
 *     - "nowpayments" -> NOWPayments gateway (hosted fallback)
 *     - "live" / "mock" (legacy) -> LivePaymentProvider (direct LTC wallet watcher)
 * If PAYMENT_PROVIDER_FALLBACK is set to the other gateway and configured, a
 * FallbackPaymentProvider wraps primary + fallback.
 */
export async function getPaymentProvider(): Promise<PaymentProvider> {
  const settings = await getRuntimeSettings();
  const env = getEnv();
  if (settings.paymentMode !== "live") {
    return new MockPaymentProvider(env);
  }

  const primaryName = activeGatewayName(env);
  const primary = buildProvider(primaryName, env, settings);

  const fallbackEnv = env.PAYMENT_PROVIDER_FALLBACK;
  if (fallbackEnv && fallbackEnv !== primaryName) {
    try {
      const fallback = buildProvider(fallbackEnv, env, settings);
      return new FallbackPaymentProvider(primary, fallback);
    } catch (error) {
      console.warn(
        `[payment] PAYMENT_PROVIDER_FALLBACK="${fallbackEnv}" is not configured; using "${primaryName}" only:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return primary;
}

export interface PaymentProviderInfo {
  /** Active provider for the current payment mode. */
  provider: PaymentProviderName | "live";
  mode: "sandbox" | "live";
  fallback: "shkeeper" | "nowpayments" | null;
  configured: boolean;
  assets: Array<{ asset: string; network: string; label: string }>;
}

/** Browser-safe provider status for /api/payment-options and verify-stack. */
export async function getPaymentProviderInfo(): Promise<PaymentProviderInfo> {
  const settings = await getRuntimeSettings();
  const env = getEnv();
  if (settings.paymentMode !== "live") {
    const pairs = supportedPairsForProvider("mock");
    return {
      provider: "mock",
      mode: "sandbox",
      fallback: null,
      configured: true,
      assets: pairs.map(publicPair),
    };
  }
  const primaryName = activeGatewayName(env);
  let configured = true;
  if (primaryName === "shkeeper") {
    configured = Boolean(env.SHKEEPER_URL?.trim() && env.SHKEEPER_API_KEY?.trim());
  } else if (primaryName === "nowpayments") {
    configured = Boolean(env.NOWPAYMENTS_API_KEY?.trim());
  }
  const fallbackEnv = env.PAYMENT_PROVIDER_FALLBACK ?? null;
  let fallback: "shkeeper" | "nowpayments" | null =
    fallbackEnv && fallbackEnv !== primaryName ? fallbackEnv : null;
  if (fallback === "shkeeper" && !(env.SHKEEPER_URL?.trim() && env.SHKEEPER_API_KEY?.trim())) {
    fallback = null;
  }
  if (fallback === "nowpayments" && !env.NOWPAYMENTS_API_KEY?.trim()) {
    fallback = null;
  }
  const pairs: readonly AssetNetworkPair[] =
    primaryName === "live"
      ? supportedPairsForProvider("live")
      : supportedPairsForProvider(primaryName);
  return {
    provider: primaryName,
    mode: "live",
    fallback,
    configured,
    assets: pairs.map(publicPair),
  };
}

function publicPair(pair: AssetNetworkPair) {
  return { asset: pair.asset, network: pair.network, label: pair.label };
}

export { ASSET_NETWORKS, PaymentProviderError };
export type { AssetNetworkPair, PaymentProviderName };
export type { PaymentProvider } from "./provider";
