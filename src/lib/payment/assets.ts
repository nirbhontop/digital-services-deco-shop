import { PaymentProviderError } from "./errors";

/**
 * Explicit (asset, network) pairs supported by the payment layer.
 * Providers only accept pairs from this table; mismatched pairs such as
 * USDT/BTC or ETH/ERC20 are rejected with UNSUPPORTED_ASSET_NETWORK.
 */
export const PAYMENT_ASSETS = ["BTC", "ETH", "LTC", "SOL", "USDT"] as const;
export type PaymentAsset = (typeof PAYMENT_ASSETS)[number];

export const PAYMENT_NETWORKS = [
  "BTC",
  "ETH",
  "LTC",
  "SOL",
  "ERC20",
  "TRC20",
  "BEP20",
  "SPL",
] as const;
export type PaymentNetwork = (typeof PAYMENT_NETWORKS)[number];

export type PaymentProviderName =
  | "mock"
  | "live"
  | "shkeeper"
  | "nowpayments";

export const PAYMENT_PROVIDER_NAMES: readonly PaymentProviderName[] = [
  "mock",
  "live",
  "shkeeper",
  "nowpayments",
];

export interface AssetNetworkPair {
  readonly asset: PaymentAsset;
  readonly network: PaymentNetwork;
  readonly label: string;
  /** SHKeeper currency identifier (crypto_name path segment). */
  readonly shkeeperCode: string;
  /** NOWPayments pay_currency code (lowercase). */
  readonly nowpaymentsCode: string;
  /** Wallet/QR URI scheme when one exists for the asset. */
  readonly uriScheme: string | null;
}

export const ASSET_NETWORKS: readonly AssetNetworkPair[] = [
  { asset: "BTC", network: "BTC", label: "Bitcoin", shkeeperCode: "BTC", nowpaymentsCode: "btc", uriScheme: "bitcoin" },
  { asset: "ETH", network: "ETH", label: "Ethereum", shkeeperCode: "ETH", nowpaymentsCode: "eth", uriScheme: "ethereum" },
  { asset: "LTC", network: "LTC", label: "Litecoin", shkeeperCode: "LTC", nowpaymentsCode: "ltc", uriScheme: "litecoin" },
  { asset: "SOL", network: "SOL", label: "Solana", shkeeperCode: "SOL", nowpaymentsCode: "sol", uriScheme: "solana" },
  { asset: "USDT", network: "ERC20", label: "USDT (ERC20)", shkeeperCode: "ETH-USDT", nowpaymentsCode: "usdterc20", uriScheme: null },
  { asset: "USDT", network: "TRC20", label: "USDT (TRC20)", shkeeperCode: "USDT", nowpaymentsCode: "usdttrc20", uriScheme: null },
  { asset: "USDT", network: "BEP20", label: "USDT (BEP20)", shkeeperCode: "BNB-USDT", nowpaymentsCode: "usdtbsc", uriScheme: null },
  { asset: "USDT", network: "SPL", label: "USDT (SPL)", shkeeperCode: "SOLANA-USDT", nowpaymentsCode: "usdtsol", uriScheme: null },
];

const PAIR_MAP = new Map<string, AssetNetworkPair>(
  ASSET_NETWORKS.map((pair) => [`${pair.asset}:${pair.network}`, pair]),
);

export interface AssetNetworkValidationOk {
  ok: true;
  pair: AssetNetworkPair;
}
export interface AssetNetworkValidationError {
  ok: false;
  code: "INVALID_ASSET" | "INVALID_NETWORK" | "INVALID_ASSET_NETWORK_PAIR" | "UNSUPPORTED_ASSET_NETWORK";
  message: string;
}

function parseAsset(raw: string): PaymentAsset | null {
  const value = raw.trim().toUpperCase();
  return (PAYMENT_ASSETS as readonly string[]).includes(value)
    ? (value as PaymentAsset)
    : null;
}

function parseNetwork(raw: string): PaymentNetwork | null {
  const value = raw.trim().toUpperCase();
  return (PAYMENT_NETWORKS as readonly string[]).includes(value)
    ? (value as PaymentNetwork)
    : null;
}

/** Pairs supported by a provider. Legacy mock/live rails are LTC-only. */
export function supportedPairsForProvider(
  provider: PaymentProviderName,
): readonly AssetNetworkPair[] {
  if (provider === "mock" || provider === "live") {
    return ASSET_NETWORKS.filter(
      (pair) => pair.asset === "LTC" && pair.network === "LTC",
    );
  }
  return ASSET_NETWORKS;
}

/**
 * Validates an explicit (asset, network) pair and checks it is supported by
 * the selected provider. Empty asset/network defaults to LTC/LTC only when
 * both are omitted (legacy LTC checkout callers).
 */
export function validateAssetNetwork(
  rawAsset: string | undefined,
  rawNetwork: string | undefined,
  provider: PaymentProviderName,
): AssetNetworkValidationOk | AssetNetworkValidationError {
  const assetInput = rawAsset?.trim() ?? "";
  const networkInput = rawNetwork?.trim() ?? "";
  if (!assetInput && !networkInput) {
    const pair = PAIR_MAP.get("LTC:LTC");
    if (!pair) {
      return { ok: false, code: "INVALID_ASSET_NETWORK_PAIR", message: "LTC/LTC is not configured." };
    }
    return { ok: true, pair };
  }
  if (!assetInput || !networkInput) {
    return {
      ok: false,
      code: "INVALID_ASSET_NETWORK_PAIR",
      message: "Both asset and network are required (for example asset=LTC&network=LTC).",
    };
  }
  const asset = parseAsset(assetInput);
  if (!asset) {
    return {
      ok: false,
      code: "INVALID_ASSET",
      message: `Unsupported asset "${rawAsset}". Supported assets: ${PAYMENT_ASSETS.join(", ")}.`,
    };
  }
  const network = parseNetwork(networkInput);
  if (!network) {
    return {
      ok: false,
      code: "INVALID_NETWORK",
      message: `Unsupported network "${rawNetwork}". Supported networks: ${PAYMENT_NETWORKS.join(", ")}.`,
    };
  }
  const pair = PAIR_MAP.get(`${asset}:${network}`);
  if (!pair) {
    return {
      ok: false,
      code: "INVALID_ASSET_NETWORK_PAIR",
      message: `${asset} is not supported on network ${network}.`,
    };
  }
  const supported = supportedPairsForProvider(provider).some(
    (candidate) =>
      candidate.asset === pair.asset && candidate.network === pair.network,
  );
  if (!supported) {
    return {
      ok: false,
      code: "UNSUPPORTED_ASSET_NETWORK",
      message: `Provider "${provider}" does not support ${asset} on ${network}.`,
    };
  }
  return { ok: true, pair };
}

export function pairForAssetNetwork(
  asset: string,
  network: string,
): AssetNetworkPair | null {
  return PAIR_MAP.get(`${asset.toUpperCase()}:${network.toUpperCase()}`) ?? null;
}

export function pairForShkeeperCode(code: string): AssetNetworkPair | null {
  const normalized = code.trim().toUpperCase();
  return (
    ASSET_NETWORKS.find((pair) => pair.shkeeperCode.toUpperCase() === normalized) ??
    null
  );
}

export function pairForNowpaymentsCode(code: string): AssetNetworkPair | null {
  const normalized = code.trim().toLowerCase();
  return (
    ASSET_NETWORKS.find(
      (pair) => pair.nowpaymentsCode.toLowerCase() === normalized,
    ) ?? null
  );
}

export function isPaymentProviderName(value: string): value is PaymentProviderName {
  return (PAYMENT_PROVIDER_NAMES as readonly string[]).includes(value);
}

/** Ensures a provider accepts the caller's pair or throws 400/409. */
export function requireSupportedPair(
  asset: string | undefined,
  network: string | undefined,
  provider: PaymentProviderName,
): AssetNetworkPair {
  const check = validateAssetNetwork(asset, network, provider);
  if (!check.ok) {
    throw new PaymentProviderError(
      check.code === "UNSUPPORTED_ASSET_NETWORK" ? 409 : 400,
      check.code,
      check.message,
    );
  }
  return check.pair;
}

export function publicAssetNetwork(pair: AssetNetworkPair) {
  return {
    asset: pair.asset,
    network: pair.network,
    label: pair.label,
  };
}

/** Normalizes a decimal crypto amount string to fixed 8 decimals (half-up). */
export function normalizeCryptoAmount(raw: unknown, decimals = 8): string | null {
  const text =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw.toFixed(12)
      : typeof raw === "string"
        ? raw.trim()
        : "";
  if (!/^\d{1,18}(?:\.\d{1,24})?$/.test(text)) return null;
  const [intPartRaw = "0", fracRaw = ""] = text.split(".");
  const intPart = intPartRaw.replace(/^0+(?=\d)/, "") || "0";
  const padded = (fracRaw + "0".repeat(decimals + 1)).slice(0, decimals + 1);
  let frac = padded.slice(0, decimals);
  const roundUp = Number(padded[decimals] ?? "0") >= 5;
  let intValue = BigInt(intPart);
  let fracValue = BigInt(frac || "0");
  if (roundUp) {
    fracValue += 1n;
    if (fracValue >= 10n ** BigInt(decimals)) {
      intValue += 1n;
      fracValue -= 10n ** BigInt(decimals);
    }
  }
  const fracString = fracValue.toString().padStart(decimals, "0");
  return `${intValue.toString()}.${fracString}`;
}

/** Normalizes a fiat-per-asset rate to 2 decimals. */
export function normalizeFiatRate(raw: unknown): string | null {
  const text =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw.toFixed(8)
      : typeof raw === "string"
        ? raw.trim()
        : "";
  if (!/^\d{1,15}(?:\.\d{1,12})?$/.test(text)) return null;
  const [intPartRaw, fracRaw = ""] = text.split(".");
  const intValue = Number(intPartRaw) || 0;
  const frac = Number((fracRaw + "00").slice(0, 2));
  const roundUp = Number((fracRaw + "0")[2] ?? "0") >= 5;
  let cents = BigInt(Math.round(intValue * 100) + frac + (roundUp ? 1 : 0));
  if (cents <= 0n) cents = 1n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}
