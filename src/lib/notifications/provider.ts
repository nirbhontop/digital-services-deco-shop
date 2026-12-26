export interface OrderNotificationContext {
  orderId: string;
  orderNumber: string;
  buyerEmail: string;
  productName: string;
  /** The collectible's SKU id (ShopItem.skuId). */
  itemSku: string;
  expectedLtcAmount: string;
  receivedLtcAmount: string;
  ltcAddress: string;
  ltcUsdRate: string;
  /** Locked payment asset/network ("LTC" for legacy orders). */
  paymentAsset?: string;
  paymentNetwork?: string;
  paymentProvider?: string;
  quoteUsdCents: number;
  expiresAt: string;
  createdAt: string;
  trackingUrl: string;
  appUrl: string;
}

/**
 * Outbound buyer notifications. Implementations must never throw for
 * business reasons; infrastructure failures are logged by the caller.
 */
export interface NotificationProvider {
  readonly name: string;
  sendOrderCreated(order: OrderNotificationContext): Promise<void>;
  sendPaymentConfirmed(order: OrderNotificationContext): Promise<void>;
  sendDelivery(
    order: OrderNotificationContext,
    deliveryPayload: string | null,
  ): Promise<void>;
}
