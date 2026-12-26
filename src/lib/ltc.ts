import { randomBytes } from "node:crypto";

export { formatRate, formatUsd } from "./format";

export const LTC_SATS_PER_COIN = 100_000_000n;

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Converts non-negative satoshis to a fixed 8-decimal LTC string. */
export function satsToLtc(sats: bigint): string {
  if (sats < 0n) throw new Error("Satoshis must be non-negative.");
  const whole = sats / LTC_SATS_PER_COIN;
  const fraction = (sats % LTC_SATS_PER_COIN).toString().padStart(8, "0");
  return `${whole.toString()}.${fraction}`;
}

const LTC_AMOUNT_PATTERN = /^(\d{1,12})(?:\.(\d{1,8}))?$/;
const RATE_PATTERN = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** Parses an LTC decimal string (max 8 decimals) into integer satoshis. */
export function ltcToSats(value: string): bigint | null {
  const match = LTC_AMOUNT_PATTERN.exec(value.trim());
  if (!match) return null;
  const whole = BigInt(match[1] ?? "0");
  const fraction = (match[2] ?? "").padEnd(8, "0");
  return whole * LTC_SATS_PER_COIN + BigInt(fraction || "0");
}

/** Normalizes any accepted LTC decimal string to fixed 8 decimals. */
export function normalizeLtcAmount(value: string): string {
  const sats = ltcToSats(value);
  return sats === null ? value : satsToLtc(sats);
}

/** Reads a Prisma Decimal's fixed 8-decimal LTC representation. */
export function decimalToLtc(value: { toFixed(dp: number): string }): string {
  return value.toFixed(8);
}

/**
 * Computes the exact LTC amount (in satoshis, rounded up) for a USD price and
 * a USD-per-LTC rate with up to two decimals. Uses integer math only.
 */
export function computeExpectedLtcSats(
  usdCents: number,
  rateUsdPerLtc: string,
): bigint {
  if (!Number.isSafeInteger(usdCents) || usdCents <= 0) {
    throw new Error("USD amount must be a positive integer number of cents.");
  }
  const match = RATE_PATTERN.exec(rateUsdPerLtc.trim());
  if (!match) throw new Error("Invalid LTC/USD rate.");
  const rateCents =
    BigInt(match[1] ?? "0") * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (rateCents <= 0n) throw new Error("LTC/USD rate must be positive.");
  const numerator = BigInt(usdCents) * LTC_SATS_PER_COIN;
  return (numerator + rateCents - 1n) / rateCents;
}

// ── Bech32 (BIP-173) for sandbox testnet deposit addresses ────────────────

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function bech32Polymod(values: readonly number[]): number {
  const generators = [
    0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3,
  ];
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let index = 0; index < 5; index += 1) {
      if (((top >>> index) & 1) === 1) {
        checksum ^= generators[index] ?? 0;
      }
    }
  }
  return checksum >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const result: number[] = [];
  for (let index = 0; index < hrp.length; index += 1) {
    result.push(hrp.charCodeAt(index) >>> 5);
  }
  result.push(0);
  for (let index = 0; index < hrp.length; index += 1) {
    result.push(hrp.charCodeAt(index) & 31);
  }
  return result;
}

function convertBits(
  data: Uint8Array | readonly number[],
  from: number,
  to: number,
  pad = true,
): number[] {
  let accumulator = 0;
  let bits = 0;
  const result: number[] = [];
  const maxValue = (1 << to) - 1;
  for (const value of data) {
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push((accumulator >>> bits) & maxValue);
    }
  }
  if (pad && bits > 0) {
    result.push((accumulator << (to - bits)) & maxValue);
  }
  return result;
}

/** Encodes 5-bit words with an HRP into a bech32 string (checksum const 1). */
export function encodeBech32(hrp: string, words: readonly number[]): string {
  const values = [
    ...bech32HrpExpand(hrp),
    ...words,
    0, 0, 0, 0, 0, 0,
  ];
  const polymod = bech32Polymod(values) ^ 1;
  const checksum: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    checksum.push((polymod >>> (5 * (5 - index))) & 31);
  }
  const payload = [...words, ...checksum]
    .map((word) => BECH32_CHARSET[word] ?? "")
    .join("");
  return `${hrp}1${payload}`;
}

/**
 * Creates a random Litecoin testnet P2WPKH address (`tltc1q…`). Used only by
 * the sandbox payment provider so local orders never point at real wallets.
 */
export function generateSandboxLtcAddress(): string {
  const program = randomBytes(20);
  const words = [0, ...convertBits(program, 8, 5)];
  return encodeBech32("tltc", words);
}

/** A human-friendly order number, e.g. `DC-20261226-4F9A1C`. */
export function generateOrderNumber(now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `DC-${date}-${suffix}`;
}

/** Generates an unguessable 36-character lowercase hex order id. */
export function generateOrderId(): string {
  return randomBytes(18).toString("hex");
}
