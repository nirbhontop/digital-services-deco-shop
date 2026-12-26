import type { Order, PurchaseAttempt, ShopItem } from "@prisma/client";
import { CATEGORY_LABELS, CATEGORY_META, isShopCategory } from "./constants";
import { maskEmail, safeDecryptDeliveryPayload } from "./crypto";
import { decimalToLtc } from "./ltc";
import type { OrderStatusValue } from "./order-status";
import type {
  AdminOrderDetail,
  AdminOrderSummary,
  OrderItemDTO,
  PublicOrderDTO,
  PurchaseAttemptDTO,
} from "./types";

type OrderWithItem = Order & { item: ShopItem };
type OrderWithItemAndLogs = OrderWithItem & {
  logs: Array<{
    id: string;
    action: string;
    actor: string;
    note: string | null;
    createdAt: Date;
  }>;
  purchaseAttempts?: PurchaseAttempt[];
};

function orderPaymentMode(order: Pick<Order, "paymentMode">): "sandbox" | "live" {
  return order.paymentMode === "live" ? "live" : "sandbox";
}

/** Compact item snapshot embedded in order DTOs. */
export function serializeOrderItem(item: ShopItem): OrderItemDTO {
  const category = isShopCategory(item.category)
    ? item.category
    : "AVATAR_DECORATION";
  return {
    skuId: item.skuId,
    name: item.name,
    category,
    categoryLabel: CATEGORY_LABELS[category] ?? CATEGORY_META[category].label,
    collection: item.collection,
    assetUrl: item.assetUrl,
  };
}

function serializePurchaseAttempt(attempt: PurchaseAttempt): PurchaseAttemptDTO {
  return {
    id: attempt.id,
    adapter: attempt.adapter,
    status: attempt.status,
    skuId: attempt.skuId,
    loadId: attempt.loadId,
    giftCode: attempt.giftCode,
    giftUrl: attempt.giftUrl,
    httpStatus: attempt.httpStatus,
    errorCode: attempt.errorCode,
    errorMessage: attempt.errorMessage,
    paymentId: attempt.paymentId,
    redirectUrl: attempt.redirectUrl,
    createdAt: attempt.createdAt.toISOString(),
    updatedAt: attempt.updatedAt.toISOString(),
  };
}

/** Public, privacy-trimmed order state for `/order/[id]` and its polling API. */
export function toPublicOrderDTO(order: OrderWithItem): PublicOrderDTO {
  const delivered = order.status === "delivered";
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status as OrderStatusValue,
    item: serializeOrderItem(order.item),
    buyerEmailMasked: maskEmail(order.buyerEmail),
    expectedLtcAmount: decimalToLtc(order.expectedLtcAmount),
    receivedLtcAmount: decimalToLtc(order.receivedLtcAmount),
    ltcAddress: order.ltcAddress,
    txid: order.txid,
    confirmations: order.confirmations,
    requiredConfirmations: order.requiredConfirmations,
    quoteUsdCents: order.quoteUsdCents,
    ltcUsdRate: order.ltcUsdRate.toFixed(2),
    expiresAt: order.expiresAt.toISOString(),
    createdAt: order.createdAt.toISOString(),
    deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
    deliveryPayload: delivered
      ? safeDecryptDeliveryPayload(order.deliveryPayload)
      : null,
    paymentMode: orderPaymentMode(order),
    paymentProvider: order.paymentProvider,
    paymentAsset: order.paymentAsset,
    paymentNetwork: order.paymentNetwork,
    providerPaymentId: order.providerPaymentId,
  };
}

export function toAdminOrderSummary(order: OrderWithItem): AdminOrderSummary {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status as OrderStatusValue,
    paymentMode: orderPaymentMode(order),
    paymentProvider: order.paymentProvider,
    paymentAsset: order.paymentAsset,
    paymentNetwork: order.paymentNetwork,
    providerPaymentId: order.providerPaymentId,
    buyerEmail: order.buyerEmail,
    item: serializeOrderItem(order.item),
    expectedLtcAmount: decimalToLtc(order.expectedLtcAmount),
    receivedLtcAmount: decimalToLtc(order.receivedLtcAmount),
    txid: order.txid,
    confirmations: order.confirmations,
    requiredConfirmations: order.requiredConfirmations,
    quoteUsdCents: order.quoteUsdCents,
    createdAt: order.createdAt.toISOString(),
    expiresAt: order.expiresAt.toISOString(),
    deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
    operatorNote: order.operatorNote,
  };
}

export function toAdminOrderDetail(
  order: OrderWithItemAndLogs,
): AdminOrderDetail {
  return {
    ...toAdminOrderSummary(order),
    ltcAddress: order.ltcAddress,
    ltcUsdRate: order.ltcUsdRate.toFixed(2),
    deliveryPayload: safeDecryptDeliveryPayload(order.deliveryPayload),
    updatedAt: order.updatedAt.toISOString(),
    logs: order.logs.map((log) => ({
      id: log.id,
      action: log.action,
      actor: log.actor,
      note: log.note,
      createdAt: log.createdAt.toISOString(),
    })),
    purchaseAttempts: (order.purchaseAttempts ?? []).map(
      serializePurchaseAttempt,
    ),
  };
}
