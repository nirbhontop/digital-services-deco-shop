import nodemailer from "nodemailer";
import { BRAND } from "../brand";
import {
  extractEmailAddress,
  HOSTINGER_SMTP_HOST,
  isValidSmtpPort,
  resolveSmtpFrom,
} from "../smtp";
import type {
  NotificationProvider,
  OrderNotificationContext,
} from "./provider";

export interface SmtpProviderConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  /** From header; empty falls back to `"Decor Vault" <user>`. */
  from?: string;
}

export interface SmtpProviderOptions {
  /** Test seam: supply a preconfigured nodemailer transport. */
  transport?: nodemailer.Transporter;
}

function orderAsset(order: OrderNotificationContext): string {
  return (order.paymentAsset ?? "LTC").toUpperCase();
}

function orderNetwork(order: OrderNotificationContext): string {
  return (order.paymentNetwork ?? orderAsset(order)).toUpperCase();
}

function assetDisplay(order: OrderNotificationContext): string {
  const asset = orderAsset(order);
  return asset === "USDT" ? `USDT (${orderNetwork(order)})` : asset;
}

function assetLabel(asset: string): string {
  switch (asset.toUpperCase()) {
    case "BTC": return "Bitcoin";
    case "ETH": return "Ethereum";
    case "SOL": return "Solana";
    case "USDT": return "USDT";
    default: return "Litecoin";
  }
}

/**
 * Builds a nodemailer SMTP transport for Hostinger or any custom server.
 * Hostinger uses smtp.hostinger.com with implicit TLS on 465 or STARTTLS on
 * 587; when SSL/TLS is off on 587 (or for Hostinger) STARTTLS is required.
 */
export function createSmtpTransport(
  config: SmtpProviderConfig,
): nodemailer.Transporter {
  if (!config.host?.trim()) {
    throw new Error("SMTP host is required when NOTIFICATION_PROVIDER=smtp.");
  }
  if (!isValidSmtpPort(config.port)) {
    throw new Error("SMTP port must be between 1 and 65535.");
  }
  const host = config.host.trim();
  const user = config.user?.trim() ?? "";
  const password = config.password ?? "";
  const auth = user && password ? { user, pass: password } : undefined;
  const implicitTls = config.secure === true;
  const requireStartTls =
    !implicitTls &&
    (config.port === 587 || host.toLowerCase() === HOSTINGER_SMTP_HOST);
  return nodemailer.createTransport({
    host,
    port: config.port,
    secure: implicitTls,
    auth,
    requireTLS: requireStartTls,
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
    socketTimeout: 20_000,
    tls: { minVersion: "TLSv1.2" },
  });
}

/** Sends buyer receipts over SMTP (Hostinger or custom) using nodemailer. */
export class SmtpNotificationProvider implements NotificationProvider {
  readonly name = "smtp";
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;

  constructor(
    private readonly config: SmtpProviderConfig,
    options: SmtpProviderOptions = {},
  ) {
    const from = resolveSmtpFrom(config.from ?? "", config.user ?? "");
    if (extractEmailAddress(from) === null) {
      throw new Error(
        "SMTP_FROM or SMTP_USER must provide a valid sender email address when NOTIFICATION_PROVIDER=smtp.",
      );
    }
    this.from = from;
    this.transporter = options.transport ?? createSmtpTransport(config);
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
      subject: `SMTP test — ${BRAND.name}`,
      text: [
        `This is a test email from your ${BRAND.name}.`,
        "",
        "If you are reading this, buyers will receive order, payment and delivery receipts through this SMTP server.",
      ].join("\n"),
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
    const asset = orderAsset(order);
    const display = assetDisplay(order);
    const label = assetLabel(asset);
    await this.send(order, `Order ${order.orderNumber} — complete your ${asset} payment`, [
      `Thanks for your order at ${BRAND.name}.`,
      "",
      `Item: ${order.productName}`,
      `Amount due: ${order.expectedLtcAmount} ${display} (quote locked at ${order.ltcUsdRate} USD/${asset})`,
      `${label} address: ${order.ltcAddress}`,
      `Network: ${orderNetwork(order)}`,
      `Quote expires: ${order.expiresAt}`,
      "",
      `Send the exact ${display} amount to the address above before the quote expires.`,
    ]);
  }

  async sendPaymentConfirmed(order: OrderNotificationContext): Promise<void> {
    const asset = orderAsset(order);
    const display = assetDisplay(order);
    const label = assetLabel(asset);
    await this.send(order, `Payment confirmed — order ${order.orderNumber}`, [
      `Your ${label} payment has been confirmed.`,
      "",
      `Item: ${order.productName}`,
      `Received: ${order.receivedLtcAmount} ${display}`,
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
