/**
 * LTC/USD rate helpers for live checkout.
 *
 * Auto mode asks several public exchange APIs in order (custom endpoint first
 * when configured) and returns the first usable USD-per-LTC rate. Every fetch
 * has a short timeout so checkout never hangs on a single dead provider.
 */

export interface LtcUsdRateQuote {
  /** USD per 1 LTC, fixed 2 decimals. */
  rateUsdPerLtc: string;
  /** Which endpoint produced the rate (e.g. "coinbase"). */
  source: string;
}

export interface FetchLtcRateOptions {
  /** Optional JSON endpoint tried before the built-in exchange sources. */
  customUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const RATE_INPUT_RE = /^\d{1,9}(?:\.\d{1,2})?$/;

/** Validates and normalizes a USD/LTC rate string to 2 decimal places. */
export function normalizeRateInput(raw: string): string | null {
  const value = raw.trim();
  if (!RATE_INPUT_RE.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0.01 || parsed > 1_000_000) {
    return null;
  }
  return parsed.toFixed(2);
}

/** Adds an operator margin (0–50%) to a fetched rate, rounded to cents. */
export function applyRateMarginPercent(rate: string, marginPercent: string): string {
  const normalized = normalizeRateInput(rate);
  if (!normalized) throw new Error("Cannot apply margin to an invalid rate.");
  const parsedMargin = Number(marginPercent.trim());
  const margin =
    Number.isFinite(parsedMargin) && parsedMargin > 0
      ? Math.min(parsedMargin, 50)
      : 0;
  const cents = Math.round(Number(normalized) * (1 + margin / 100) * 100);
  return (Math.max(1, cents) / 100).toFixed(2);
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{1,12}(?:\.\d{1,12})?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

function normalizeCandidate(value: number | null): string | null {
  if (value === null) return null;
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || cents < 1) return null;
  const rate = cents / 100;
  if (rate > 1_000_000) return null;
  return rate.toFixed(2);
}

function parseCoinbase(payload: unknown): number | null {
  const data = asRecord(asRecord(payload)?.data);
  return asPositiveNumber(data?.amount);
}

function parseKraken(payload: unknown): number | null {
  const result = asRecord(asRecord(payload)?.result);
  if (!result) return null;
  for (const key of Object.keys(result)) {
    const entry = asRecord(result[key]);
    const close = entry?.c;
    if (Array.isArray(close)) {
      const value = asPositiveNumber(close[0]);
      if (value !== null) return value;
    }
  }
  return null;
}

function parseBinance(payload: unknown): number | null {
  return asPositiveNumber(asRecord(payload)?.price);
}

function parseCoingecko(payload: unknown): number | null {
  return asPositiveNumber(asRecord(asRecord(payload)?.litecoin)?.usd);
}

function parseBitstamp(payload: unknown): number | null {
  const record = asRecord(payload);
  return asPositiveNumber(record?.last) ?? asPositiveNumber(record?.ask);
}

function parseCustom(payload: unknown): number | null {
  const direct = asPositiveNumber(payload);
  if (direct !== null) return direct;
  const record = asRecord(payload);
  if (!record) return null;
  for (const key of [
    "rate",
    "price",
    "usd",
    "amount",
    "last",
    "ltcUsd",
    "value",
    "close",
  ]) {
    const value = asPositiveNumber(record[key]);
    if (value !== null) return value;
  }
  const coingecko = parseCoingecko(payload);
  if (coingecko !== null) return coingecko;
  const kraken = parseKraken(payload);
  if (kraken !== null) return kraken;
  for (const nestedKey of ["data", "result"]) {
    const nested = asRecord(record[nestedKey]);
    if (!nested) continue;
    for (const key of ["rate", "price", "usd", "amount", "last", "value"]) {
      const value = asPositiveNumber(nested[key]);
      if (value !== null) return value;
    }
    const entries = Object.values(nested);
    if (entries.length > 0) {
      const only = entries.length === 1 ? entries[0] : undefined;
      const single = asPositiveNumber(only);
      if (single !== null) return single;
    }
  }
  return null;
}

interface RateSource {
  name: string;
  url: string;
  parse: (payload: unknown) => number | null;
}

const DEFAULT_SOURCES: readonly RateSource[] = [
  {
    name: "coinbase",
    url: "https://api.coinbase.com/v2/prices/LTC-USD/spot",
    parse: parseCoinbase,
  },
  {
    name: "kraken",
    url: "https://api.kraken.com/0/public/Ticker?pair=LTCUSD",
    parse: parseKraken,
  },
  {
    name: "binance",
    url: "https://api.binance.com/api/v3/ticker/price?symbol=LTCUSDT",
    parse: parseBinance,
  },
  {
    name: "coingecko",
    url: "https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd",
    parse: parseCoingecko,
  },
  {
    name: "bitstamp",
    url: "https://www.bitstamp.net/api/v2/ticker/ltcusd/",
    parse: parseBitstamp,
  },
];

const DEFAULT_TIMEOUT_MS = 4_000;

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`timed out after ${timeoutMs} ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches the current LTC/USD rate from the first provider that answers with
 * a plausible USD price. Throws when every source fails.
 */
export async function fetchLtcUsdRate(
  options: FetchLtcRateOptions = {},
): Promise<LtcUsdRateQuote> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sources: RateSource[] = [];
  const customUrl = options.customUrl?.trim();
  if (customUrl) {
    sources.push({ name: "custom", url: customUrl, parse: parseCustom });
  }
  sources.push(...DEFAULT_SOURCES);

  const failures: string[] = [];
  for (const source of sources) {
    try {
      const payload = await fetchJson(source.url, fetchImpl, timeoutMs);
      const rate = normalizeCandidate(source.parse(payload));
      if (rate) return { rateUsdPerLtc: rate, source: source.name };
      failures.push(`${source.name}: no usable USD rate in response`);
    } catch (error) {
      failures.push(
        `${source.name}: ${error instanceof Error ? error.message : "request failed"}`,
      );
    }
  }
  throw new Error(`Live LTC/USD rate unavailable (${failures.join("; ")}).`);
}
