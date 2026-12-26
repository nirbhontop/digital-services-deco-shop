import nodemailer from "nodemailer";
import { BRAND } from "../brand";
import type { AppEnv } from "../env";
import type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";

function fromHeader(env: AppEnv): string {
  const from = env.SMTP_FROM?.trim();
  if (!from) throw new Error("SMTP_FROM is required when NOTIFICATION_PROVIDER=smtp.");
  return from;
}

/** Sends buyer receipts over SMTP using nodemailer. */
export class SmtpNotificationProvider implements NotificationProvider {
  readonly name = "smtp";
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;

  constructor(private readonly env: AppEnv) {
    if (!env.SMTP_HOST) {
      throw new Error("SMTP_HOST is required when NOTIFICATION_PROVIDER=smtp.");
    }
    this.from = fromHeader(env);
    const auth =
      env.SMTP_USER && env.SMTP_PASSWORD
        ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
        : undefined;
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 587,
      secure: env.SMTP_SECURE === "true",
      auth,
    });
  }

  private async send(
    order: OrderNotificationContext,
    subject: string,
    lines: string[],
  ): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: order.buyerEmail,
      subject,
      text: [...lines, "", `Track this order: ${order.trackingUrl}`].join("\n"),
    });
  }

  async sendOrderCreated(order: OrderNotificationContext): Promise<void> {
    await this.send(order, `Order ${order.orderNumber} — complete your LTC payment`, [
      `Thanks for your order at ${BRAND.name}.`,
      "",
      `Item: ${order.productName}`,
      `Amount due: ${order.expectedLtcAmount} LTC (quote locked at ${order.ltcUsdRate} USD/LTC)`,
      `Litecoin address: ${order.ltcAddress}`,
      `Quote expires: ${order.expiresAt}`,
      "",
      `Send the exact LTC amount to the address above before the quote expires.`,
    ]);
  }

  async sendPaymentConfirmed(order: OrderNotificationContext): Promise<void> {
    await this.send(order, `Payment confirmed — order ${order.orderNumber}`, [
      `Your Litecoin payment has been confirmed.`,
      "",
      `Item: ${order.productName}`,
      `Received: ${order.receivedLtcAmount} LTC`,
      "",
      `Your order is now being prepared for fulfillment.`,
    ]);
  }

  async sendDelivery(
    order: OrderNotificationContext,
    deliveryPayload: string | null,
  ): Promise<void> {
    const lines = [
      `Your order from ${BRAND.name} is ready.`,
      "",
      `Item: ${order.productName}`,
      `Order number: ${order.orderNumber}`,
      "",
    ];
    if (deliveryPayload) {
      lines.push("Your delivery:", deliveryPayload, "");
    } else {
      lines.push(
        "Your order has been marked delivered. Keep this email and your order number for support.",
        "",
      );
    }
    lines.push("This is your receipt.");
    await this.send(order, `Your delivery — order ${order.orderNumber}`, lines);
  }
}
