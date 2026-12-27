import { getEnv } from "../env";
import { decimalToLtc } from "../ltc";
import { prisma } from "../prisma";
import { getRuntimeSettings } from "../settings";
import { ConsoleNotificationProvider } from "./console-provider";
import { GmailNotificationProvider } from "./gmail-provider";
import type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";
import { SmtpNotificationProvider } from "./smtp-provider";

export type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";

/**
 * Resolves the active notification provider from saved runtime settings
 * (Admin → Settings) layered over .env defaults:
 * - "gmail"   : buyer receipts sent through Gmail SMTP (address + app password)
 * - "console" : logs what would be emailed (no real mail)
 * - "smtp"    : Hostinger or custom SMTP server from saved settings (or SMTP_* env)
 */
export async function getNotificationProvider(): Promise<NotificationProvider> {
  const settings = await getRuntimeSettings();
  switch (settings.notificationProvider) {
    case "gmail":
      return new GmailNotificationProvider(
        settings.gmailUser,
        settings.gmailAppPassword,
      );
    case "smtp":
      return new SmtpNotificationProvider({
        host: settings.smtpHost,
        port: settings.smtpPort,
        secure: settings.smtpSecure,
        user: settings.smtpUser,
        password: settings.smtpPassword,
        from: settings.smtpFrom,
      });
    case "console":
    default:
      return new ConsoleNotificationProvider();
  }
}

async function loadNotificationContext(
  orderId: string,
): Promise<OrderNotificationContext | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { item: true },
  });
  if (!order) return null;
  const env = getEnv();
  const appUrl = env.APP_URL.replace(/\/+$/, "");
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    buyerEmail: order.buyerEmail,
    productName: order.item.name,
    itemSku: order.item.skuId,
    expectedLtcAmount: decimalToLtc(order.expectedLtcAmount),
    receivedLtcAmount: decimalToLtc(order.receivedLtcAmount),
    ltcAddress: order.ltcAddress,
    ltcUsdRate: order.ltcUsdRate.toFixed(2),
    paymentAsset: order.paymentAsset || "LTC",
    paymentNetwork: order.paymentNetwork || "LTC",
    paymentProvider: order.paymentProvider || order.paymentMode,
    quoteUsdCents: order.quoteUsdCents,
    expiresAt: order.expiresAt.toISOString(),
    createdAt: order.createdAt.toISOString(),
    trackingUrl: `${appUrl}/order/${order.id}`,
    appUrl,
  };
}

async function dispatch(
  label: string,
  orderId: string,
  action: (provider: NotificationProvider, context: OrderNotificationContext) => Promise<void>,
): Promise<void> {
  try {
    const context = await loadNotificationContext(orderId);
    if (!context) return;
    const provider = await getNotificationProvider();
    await action(provider, context);
  } catch (error) {
    console.error(`[notifications] ${label} failed for order ${orderId}`, error);
  }
}

export async function sendOrderCreatedNotification(orderId: string): Promise<void> {
  await dispatch("sendOrderCreated", orderId, (provider, context) =>
    provider.sendOrderCreated(context),
  );
}

export async function sendPaymentConfirmedNotification(orderId: string): Promise<void> {
  await dispatch("sendPaymentConfirmed", orderId, (provider, context) =>
    provider.sendPaymentConfirmed(context),
  );
}

export async function sendDeliveryNotification(
  orderId: string,
  deliveryPayload: string | null,
): Promise<void> {
  await dispatch("sendDelivery", orderId, (provider, context) =>
    provider.sendDelivery(context, deliveryPayload),
  );
}
