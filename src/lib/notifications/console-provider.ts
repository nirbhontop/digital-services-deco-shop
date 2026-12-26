import type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";

/**
 * Development notification provider: writes what would be emailed to stdout.
 */
export class ConsoleNotificationProvider implements NotificationProvider {
  readonly name = "console";

  async sendOrderCreated(order: OrderNotificationContext): Promise<void> {
    console.info(
      `[notify:console] order_created → ${order.buyerEmail} | ${order.orderNumber} | ${order.productName} | ${order.expectedLtcAmount} ${order.paymentAsset ?? "LTC"} | expires ${order.expiresAt} | ${order.trackingUrl}`,
    );
  }

  async sendPaymentConfirmed(order: OrderNotificationContext): Promise<void> {
    console.info(
      `[notify:console] payment_confirmed → ${order.buyerEmail} | ${order.orderNumber} | ${order.receivedLtcAmount} ${order.paymentAsset ?? "LTC"} received | queued for fulfillment | ${order.trackingUrl}`,
    );
  }

  async sendDelivery(
    order: OrderNotificationContext,
    deliveryPayload: string | null,
  ): Promise<void> {
    console.info(
      `[notify:console] delivery_receipt → ${order.buyerEmail} | ${order.orderNumber} | ${order.productName} | ${deliveryPayload ? `payload: ${deliveryPayload}` : "no payload (ticket instructions)"} | ${order.trackingUrl}`,
    );
  }
}
