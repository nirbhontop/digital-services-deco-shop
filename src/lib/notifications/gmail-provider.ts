import nodemailer from "nodemailer";
import { normalizeGmailAppPassword } from "../gmail";
import type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";

export const GMAIL_SMTP_HOST = "smtp.gmail.com";
export const GMAIL_SMTP_PORT = 465;
export const GMAIL_FROM_NAME = "Digital Services Deco Shop";

export interface GmailProviderOptions {
  /** Test seam: supply a preconfigured nodemailer transport. */
  transport?: nodemailer.Transporter;
  /** Test seam: override the SMTP endpoint. */
  host?: string;
  port?: number;
  secure?: boolean;
}

function createGmailTransport(
  user: string,
  appPassword: string,
  options: GmailProviderOptions,
): nodemailer.Transporter {
  if (options.transport) return options.transport;
  return nodemailer.createTransport({
    host: options.host ?? GMAIL_SMTP_HOST,
    port: options.port ?? GMAIL_SMTP_PORT,
    secure: options.secure ?? (options.port === undefined || options.port === GMAIL_SMTP_PORT),
    auth: { user, pass: normalizeGmailAppPassword(appPassword) },
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
    socketTimeout: 15_000,
  });
}

function fromHeader(user: string): string {
  return `"${GMAIL_FROM_NAME}" <${user}>`;
}

interface EmailMessage {
  subject: string;
  lines: string[];
}

function orderCreatedMessage(order: OrderNotificationContext): EmailMessage {
  return {
    subject: `Order ${order.orderNumber} — complete your LTC payment`,
    lines: [
      "Thanks for your order at Digital Services Deco Shop.",
      "",
      `Item: ${order.productName}`,
      `Amount due: ${order.expectedLtcAmount} LTC (quote locked at ${order.ltcUsdRate} USD/LTC)`,
      `Litecoin address: ${order.ltcAddress}`,
      `Quote expires: ${order.expiresAt}`,
      "",
      "Send the exact LTC amount to the address above before the quote expires.",
      "You can also copy the address and amount from your order page:",
      order.trackingUrl,
    ],
  };
}

function paymentConfirmedMessage(order: OrderNotificationContext): EmailMessage {
  return {
    subject: `Payment confirmed — order ${order.orderNumber}`,
    lines: [
      "Your Litecoin payment has been confirmed.",
      "",
      `Item: ${order.productName}`,
      `Received: ${order.receivedLtcAmount} LTC`,
      "",
      "Your order is now being prepared for fulfillment. We will email your delivery as soon as it is ready.",
      `Track this order: ${order.trackingUrl}`,
    ],
  };
}

function deliveryMessage(
  order: OrderNotificationContext,
  deliveryPayload: string | null,
): EmailMessage {
  const lines = [
    "Your order from Digital Services Deco Shop is ready.",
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
  lines.push("This is your receipt.", `View your order: ${order.trackingUrl}`);
  return {
    subject: `Your delivery — order ${order.orderNumber}`,
    lines,
  };
}

/**
 * Sends buyer receipts through Gmail SMTP (smtp.gmail.com:465, implicit TLS)
 * authenticated with a Gmail address and a 16-character Google app password.
 */
export class GmailNotificationProvider implements NotificationProvider {
  readonly name = "gmail";
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;

  constructor(
    private readonly user: string,
    appPassword: string,
    options: GmailProviderOptions = {},
  ) {
    this.transporter = createGmailTransport(user, appPassword, options);
    this.from = fromHeader(user);
  }

  /** Verifies SMTP credentials/connection without sending mail. */
  async verify(): Promise<void> {
    await this.transporter.verify();
  }

  /** Sends a plain test email (used by the admin settings test button). */
  async sendTest(to: string): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to,
      subject: "Gmail test — Digital Services Deco Shop",
      text: [
        "This is a test email from your Digital Services Deco Shop.",
        "",
        "If you are reading this, buyers will receive order, payment and delivery receipts through this Gmail account.",
      ].join("\n"),
    });
  }

  private async send(
    order: OrderNotificationContext,
    message: EmailMessage,
  ): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: order.buyerEmail,
      subject: message.subject,
      text: message.lines.join("\n"),
    });
  }

  async sendOrderCreated(order: OrderNotificationContext): Promise<void> {
    await this.send(order, orderCreatedMessage(order));
  }

  async sendPaymentConfirmed(order: OrderNotificationContext): Promise<void> {
    await this.send(order, paymentConfirmedMessage(order));
  }

  async sendDelivery(
    order: OrderNotificationContext,
    deliveryPayload: string | null,
  ): Promise<void> {
    await this.send(order, deliveryMessage(order, deliveryPayload));
  }
}

/** Readable text for common Gmail SMTP auth/connection failures. */
export function describeGmailError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/535|Username and Password not accepted|Invalid login/i.test(raw)) {
    return "Gmail rejected the address or app password (535). Make sure 2-Step Verification is on and use a fresh 16-character App Password generated for this account.";
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|timeout/i.test(raw)) {
    return `Could not reach Gmail SMTP: ${raw}`;
  }
  return raw;
}
