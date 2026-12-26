import type { ShopCategory } from "./constants";
import type { OrderStatusValue } from "./order-status";

export type PriceSource = "override" | "rule" | "official";

export type AnimatedAssetKind = "IMAGE" | "VIDEO";

export type BundlePieceRole = "decoration" | "effect" | "nameplate" | "frame";

export type FrameLayerOrder = "front" | "back";
export type FrameLayerAnchor = "top" | "bottom" | "center";
export type FrameLayerType = "staple" | "rail" | "border";

/** One static layer image of a Discord profile frame. */
export interface FrameLayerConfig {
  id: string;
  order: FrameLayerOrder;
  anchor: FrameLayerAnchor;
  layerType: FrameLayerType;
  url: string;
}

/** Geometry + layers for rendering a real Discord profile frame around a profile card. */
export interface FrameConfig {
  innerWidth: number;
  overflowTop: number;
  overflowBottom: number;
  overflowHorizontal: number;
  layers: FrameLayerConfig[];
}

/** One real bundled collectible inside a Discord Shop bundle. */
export interface BundleItemDTO {
  role: BundlePieceRole;
  skuId: string;
  name: string;
  assetUrl: string | null;
  animatedAssetUrl: string | null;
  animatedAssetKind: AnimatedAssetKind | null;
  palette: string | null;
  paletteLabel: string | null;
  /** Present when the bundled piece is a profile frame. */
  frame?: FrameConfig | null;
}

export type PriceCurrency = "USD" | "ORBS";

export interface ResolvedPrice {
  /** Currency used for the resolved customer-facing price. */
  currency: PriceCurrency;
  /** Official Discord price, in USD cents (0 for orb-only items). */
  officialCents: number;
  /** Official Discord Orb price when the source provides one. */
  officialOrbAmount: number | null;
  officialDisplay: string;
  /** Numeric resolved USD amount used for sorting and price-tier filtering. */
  amountCents: number;
  /** Resolved Orb amount for orb-only items; null for USD-priced items. */
  orbAmount: number | null;
  /** Stable key distinguishing USD cents from Orb amounts in UI filters. */
  tierKey: string;
  /** What customers see: a rule label if present, otherwise formatted price. */
  display: string;
  label: string | null;
  source: PriceSource;
}

export interface PriceRuleInput {
  officialPriceCents: number;
  customPriceCents: number;
  label: string | null;
}

export interface ShopItemDTO {
  id: number;
  skuId: string;
  name: string;
  description: string;
  category: ShopCategory;
  categoryLabel: string;
  collection: string;
  assetUrl: string;
  animatedAssetUrl: string | null;
  animatedAssetKind: AnimatedAssetKind | null;
  backdropUrl: string | null;
  bundleItems: BundleItemDTO[];
  frame: FrameConfig | null;
  palette: string | null;
  paletteLabel: string | null;
  accentColor: string;
  officialPriceCents: number;
  officialOrbPrice: number | null;
  customPriceOverrideCents: number | null;
  isHidden: boolean;
  firstSeenAt: string;
  lastSyncedAt: string;
  isNew: boolean;
  price: ResolvedPrice;
}

export interface PriceRuleDTO {
  id: number;
  officialPriceCents: number;
  customPriceCents: number;
  label: string | null;
  officialDisplay: string;
  customDisplay: string;
  updatedAt: string;
}

export interface SyncResult {
  /** New SKUs added to the shop by this sync. */
  added: number;
  /** Existing rows rewritten by this sync (always 0: sync is additive). */
  updated: number;
  /** Upstream SKUs already present in the catalogue, left untouched. */
  matched: number;
  total: number;
  skipped: number;
  syncedAt: string;
}

/** Browser-safe view of the automatic catalogue refresh (/admin/settings). */
export interface CatalogSyncStatusDTO {
  enabled: boolean;
  sourceUrl: string;
  intervalMinutes: number;
  running: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastResult: SyncResult | null;
  lastError: string | null;
  nextRunAt: string | null;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  details?: Record<string, string>;
}

export interface ItemsResponse {
  items: ShopItemDTO[];
  count: number;
  generatedAt: string;
}

// ── Orders / checkout / fulfillment ────────────────────────────────────────

/** Snapshot of the collectible attached to an order (ShopItem fields). */
export interface OrderItemDTO {
  skuId: string;
  name: string;
  category: ShopCategory;
  categoryLabel: string;
  collection: string;
  assetUrl: string;
}

export interface PublicOrderDTO {
  id: string;
  orderNumber: string;
  status: OrderStatusValue;
  item: OrderItemDTO;
  buyerEmailMasked: string;
  expectedLtcAmount: string;
  receivedLtcAmount: string;
  ltcAddress: string;
  txid: string | null;
  confirmations: number;
  requiredConfirmations: number;
  quoteUsdCents: number;
  ltcUsdRate: string;
  expiresAt: string;
  createdAt: string;
  deliveredAt: string | null;
  /** Plaintext delivery payload, only present once the order is delivered. */
  deliveryPayload: string | null;
  paymentMode: "sandbox" | "live";
  paymentProvider: string;
  paymentAsset: string;
  paymentNetwork: string;
  providerPaymentId: string | null;
}

export interface FulfillmentLogDTO {
  id: string;
  action: string;
  actor: string;
  note: string | null;
  createdAt: string;
}

/** One outbound automated Discord gift-purchase attempt (operator view). */
export interface PurchaseAttemptDTO {
  id: string;
  adapter: string;
  status: string; // pending | succeeded | failed | unknown
  skuId: string;
  loadId: string;
  giftCode: string | null;
  giftUrl: string | null;
  httpStatus: number | null;
  errorCode: number | null;
  errorMessage: string | null;
  paymentId: string | null;
  redirectUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatusValue;
  paymentMode: PaymentMode;
  paymentProvider: string;
  paymentAsset: string;
  paymentNetwork: string;
  providerPaymentId: string | null;
  buyerEmail: string;
  item: OrderItemDTO;
  expectedLtcAmount: string;
  receivedLtcAmount: string;
  txid: string | null;
  confirmations: number;
  requiredConfirmations: number;
  quoteUsdCents: number;
  createdAt: string;
  expiresAt: string;
  deliveredAt: string | null;
  operatorNote: string | null;
}

export interface AdminOrderDetail extends AdminOrderSummary {
  ltcAddress: string;
  ltcUsdRate: string;
  deliveryPayload: string | null;
  updatedAt: string;
  logs: FulfillmentLogDTO[];
  /** Newest first. Empty unless the order was attempted through an adapter. */
  purchaseAttempts: PurchaseAttemptDTO[];
}

export type StatusCounts = Record<OrderStatusValue, number> & {
  total: number;
};

// ── Operator runtime settings (/admin/settings) ────────────────────────────

export type PaymentMode = "sandbox" | "live";
export type LtcRateMode = "auto" | "fixed";
export type FulfillmentAdapterSetting = "manual_queue" | "discord_gift";
export type NotificationProviderSetting = "console" | "gmail" | "smtp";

export interface AdminSettingsValues {
  paymentMode: PaymentMode;
  ltcWalletAddress: string;
  ltcRateMode: LtcRateMode;
  ltcManualRate: string;
  ltcRateMarginPercent: string;
  ltcRateUrl: string;
  ltcEsploraUrl: string;
  fulfillmentAdapter: FulfillmentAdapterSetting;
  discordPaymentSourceId: string;
  discordPaymentCurrency: string;
  discordPaymentCountryCode: string;
  discordPurchaseToken: string;
  discordApiBaseUrl: string;
  notificationProvider: NotificationProviderSetting;
  gmailUser: string;
}

export interface AdminSettingsDTO {
  settings: AdminSettingsValues;
  ltcWallet: {
    valid: boolean;
    kind: string | null;
    error: string | null;
  };
  discordToken: {
    configured: boolean;
    source: "saved" | "environment" | "none";
    preview: string | null;
  };
  gmail: {
    configured: boolean;
    source: "saved" | "environment" | "none";
  };
  catalogSync: CatalogSyncStatusDTO;
  discordReady: boolean;
  issues: string[];
}

export interface GmailTestDTO {
  ok: boolean;
  to: string;
  message: string;
}

export interface DiscordPaymentSourceDTO {
  id: string;
  type: number | null;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  isDefault: boolean;
  invalid: boolean;
  label: string;
}

export interface DiscordAccountInfoDTO {
  id: string;
  username: string;
  globalName: string | null;
}

export interface DiscordAccountTestDTO {
  account: DiscordAccountInfoDTO;
  paymentSources: DiscordPaymentSourceDTO[];
  sourcesError: string | null;
}

export interface WalletTestDTO {
  ok: boolean;
  wallet: {
    valid: boolean;
    kind: string | null;
    error: string | null;
    normalized: string | null;
  };
  rate: {
    rateUsdPerLtc: string;
    source: string;
  } | null;
  rateError: string | null;
  esplora: {
    ok: boolean;
    tipHeight: number | null;
    error: string | null;
  };
}
