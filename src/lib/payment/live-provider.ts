import { randomBytes } from "node:crypto";
import { validateLitecoinAddress } from "../ltc-address";
import { computeExpectedLtcSats, satsToLtc } from "../ltc";
import { prisma } from "../prisma";
import type { RuntimeSettings } from "../settings";
import type {
  CreateDepositAddressInput,
  CreateQuoteInput,
  PaymentProvider,
  PaymentQuote,
} from "./provider";
import {
  applyRateMarginPercent,
  fetchLtcUsdRate,
  normalizeRateInput,
} from "./rate";

export class LivePaymentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "LivePaymentError";
    this.status = status;
    this.code = code;
  }
}

const LIVE_ORDER_STATUSES = ["pending_payment", "confirming", "expired"] as const;

function randomTag(min: number, max: number): bigint {
  const span = BigInt(max - min + 1);
  return BigInt(min) + (BigInt(randomBytes(4).readUInt32BE(0)) % span);
}

/**
 * Picks a unique exact LTC amount for a new order paid to the operator's
 * shared wallet address.
 *
 * All live orders pay the same wallet; the watcher matches incoming
 * transactions by exact amount. A tiny deterministic-per-order satoshi tag
 * (1–9,999 sats ≈ at most a cent or two) makes every open order's amount
 * unique so payments can be attributed without HD address derivation.
 */
async function allocateUniqueLiveAmount(
  walletAddress: string,
  baseSats: bigint,
): Promise<bigint> {
  const existing = await prisma.order.findMany({
    where: {
      ltcAddress: walletAddress,
      status: { in: [...LIVE_ORDER_STATUSES] },
    },
    select: { expectedLtcAmount: true },
  });
  const used = new Set(existing.map((row) => row.expectedLtcAmount.toFixed(8)));

  for (let attempt = 0; attempt < 80; attempt += 1) {
    const candidate = baseSats + randomTag(1, 9_999);
    if (!used.has(satsToLtc(candidate))) return candidate;
  }
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const candidate = baseSats + randomTag(10_000, 99_999);
    if (!used.has(satsToLtc(candidate))) return candidate;
  }
  // Extremely unlikely: thousands of open orders at this wallet with every
  // random tag colliding. Keep walking upward deterministically to stay unique.
  let candidate = baseSats + 1n;
  while (used.has(satsToLtc(candidate))) candidate += 1n;
  return candidate;
}

export interface LivePaymentProviderOptions {
  /** Test seam: custom fetch for the rate API. */
  fetchImpl?: typeof fetch;
}

/**
 * Real Litecoin payment provider.
 *
 * - Quotes use a live LTC/USD rate (public exchange APIs, optional custom URL
 *   and margin) or a fixed operator rate, converted to exact satoshis with
 *   integer math.
 * - The deposit address is the operator's configured mainnet LTC wallet; each
 *   order gets a unique exact amount matched by the live watcher.
 */
export class LivePaymentProvider implements PaymentProvider {
  readonly name = "live" as const;
  readonly mode = "live" as const;
  private readonly settings: RuntimeSettings;
  private readonly fetchImpl: typeof fetch | undefined;

  constructor(settings: RuntimeSettings, options: LivePaymentProviderOptions = {}) {
    this.settings = settings;
    this.fetchImpl = options.fetchImpl;
  }

  supports(asset: string, network: string): boolean {
    return asset.toUpperCase() === "LTC" && network.toUpperCase() === "LTC";
  }

  private resolveWallet(): string {
    const check = validateLitecoinAddress(this.settings.ltcWalletAddress);
    if (!check.valid) {
      throw new LivePaymentError(
        503,
        "LIVE_WALLET_NOT_CONFIGURED",
        `Live LTC payments need a valid wallet address: ${check.error} Update it in Admin → Settings.`,
      );
    }
    return check.normalized;
  }

  private async resolveRate(): Promise<string> {
    const manualRate = normalizeRateInput(this.settings.ltcManualRate);
    if (this.settings.ltcRateMode === "fixed") {
      if (!manualRate) {
        throw new LivePaymentError(
          503,
          "LIVE_RATE_NOT_CONFIGURED",
          "Fixed LTC rate mode needs a valid USD per LTC rate. Set it in Admin → Settings.",
        );
      }
      return manualRate;
    }

    try {
      const fetched = await fetchLtcUsdRate({
        customUrl: this.settings.ltcRateUrl || undefined,
        fetchImpl: this.fetchImpl,
      });
      return applyRateMarginPercent(
        fetched.rateUsdPerLtc,
        this.settings.ltcRateMarginPercent,
      );
    } catch (error) {
      if (manualRate) {
        console.warn(
          "[live-payment] live rate unavailable, using configured fallback rate:",
          error instanceof Error ? error.message : error,
        );
        return manualRate;
      }
      throw new LivePaymentError(
        503,
        "LIVE_RATE_UNAVAILABLE",
        "Could not fetch the live LTC/USD rate. Try again in a moment, or set a fallback LTC price in Admin → Settings.",
      );
    }
  }

  async createQuote(input: CreateQuoteInput): Promise<PaymentQuote> {
    const wallet = this.resolveWallet();
    const rateUsdPerLtc = await this.resolveRate();
    const baseSats = computeExpectedLtcSats(input.usdCents, rateUsdPerLtc);
    const sats = await allocateUniqueLiveAmount(wallet, baseSats);
    const start = input.now ?? new Date();
    return {
      usdCents: input.usdCents,
      ltcAmount: satsToLtc(sats),
      rateUsdPerLtc,
      expiresAt: new Date(start.getTime() + input.ttlMinutes * 60_000),
      provider: "live",
      asset: "LTC",
      network: "LTC",
    };
  }

  async createDepositAddress(
    _input: CreateDepositAddressInput,
  ): Promise<string> {
    return this.resolveWallet();
  }
}
