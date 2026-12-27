/**
 * Pure SMTP helpers shared by runtime settings, the SMTP notifier and the
 * admin settings API (no nodemailer import here, safe for client imports).
 */

import { BRAND } from "./brand";

export const HOSTINGER_SMTP_HOST = "smtp.hostinger.com";
export const HOSTINGER_SMTP_SSL_PORT = 465;
export const HOSTINGER_SMTP_STARTTLS_PORT = 587;
export const DEFAULT_SMTP_PORT = 587;

export interface SmtpServerPreset {
  id: "hostinger-ssl" | "hostinger-starttls";
  label: string;
  host: string;
  port: number;
  secure: boolean;
}

/** Hostinger email SMTP endpoints: implicit TLS on 465 or STARTTLS on 587. */
export const HOSTINGER_SMTP_PRESETS: readonly SmtpServerPreset[] = [
  {
    id: "hostinger-ssl",
    label: "Hostinger SSL/TLS (465)",
    host: HOSTINGER_SMTP_HOST,
    port: HOSTINGER_SMTP_SSL_PORT,
    secure: true,
  },
  {
    id: "hostinger-starttls",
    label: "Hostinger STARTTLS (587)",
    host: HOSTINGER_SMTP_HOST,
    port: HOSTINGER_SMTP_STARTTLS_PORT,
    secure: false,
  },
];

const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Lowercases and validates an SMTP server hostname (no scheme, no spaces). */
export function normalizeSmtpHost(raw: string): string | null {
  const host = raw.trim().toLowerCase();
  if (!host || !HOSTNAME_RE.test(host)) return null;
  return host;
}

export function isHostingerSmtpHost(host: string): boolean {
  return host.trim().toLowerCase() === HOSTINGER_SMTP_HOST;
}

export function isValidSmtpPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65_535;
}

/** Trims the SMTP username/email; validation stays provider-agnostic. */
export function normalizeSmtpUser(raw: string): string {
  return raw.trim();
}

export function isValidSmtpUser(raw: string): boolean {
  const user = raw.trim();
  return (
    user.length > 0 &&
    user.length <= 254 &&
    !/[\s<>]/.test(user) &&
    !/[\r\n]/.test(user)
  );
}

/**
 * Extracts the bare address from a plain email or a `Display Name <email>`
 * header. Returns null when malformed.
 */
export function extractEmailAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 320 || /[\r\n]/.test(trimmed)) return null;
  let email = trimmed;
  const angle = trimmed.match(/<([^<>]+)>\s*$/);
  if (angle) {
    const display = trimmed.slice(0, angle.index ?? 0).trim();
    const inner = angle[1]?.trim();
    if (!inner || display.includes("<") || display.includes(">")) return null;
    email = inner;
  } else if (/[<>]/.test(trimmed)) {
    return null;
  }
  if (email.length === 0 || email.length > 254 || /\s/.test(email)) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/**
 * Validates the From header. Empty is allowed and resolves to
 * `"Decor Vault" <smtpUser>` when the username is an email address.
 */
export function normalizeSmtpFrom(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (extractEmailAddress(trimmed) === null) return null;
  return trimmed;
}

export function resolveSmtpFrom(from: string, user: string): string {
  const trimmed = from.trim();
  if (trimmed !== "") return trimmed;
  const username = user.trim();
  if (!username) return "";
  return `"${BRAND.name}" <${username}>`;
}

/** Human-readable guidance for common SMTP connection/auth failures. */
export function describeSmtpError(error: unknown, host = ""): string {
  const raw = error instanceof Error ? error.message : String(error);
  const hostinger = isHostingerSmtpHost(host);
  if (
    /535|EAUTH|Invalid login|authentication failed|bad username|username and password not accepted/i.test(
      raw,
    )
  ) {
    return hostinger
      ? "Hostinger rejected the mailbox address or password (535). Use the full Hostinger email address as the username and that mailbox's password, and confirm SMTP access is enabled for the mailbox in hPanel."
      : `SMTP authentication failed (535): ${raw}`;
  }
  if (/wrong version number|ssl3_get_record|tls|ssl|handshake|EPROTO/i.test(raw)) {
    return hostinger
      ? "Could not establish TLS with smtp.hostinger.com. Use port 465 with SSL/TLS enabled (recommended) or port 587 with SSL/TLS off for STARTTLS."
      : `SMTP TLS handshake failed: ${raw}. Use port 465 with SSL/TLS on, or port 587 with STARTTLS and SSL/TLS off.`;
  }
  if (
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ESOCKET|ECONNECTION|timeout|greeting/i.test(
      raw,
    )
  ) {
    return `Could not reach the SMTP server${host ? ` ${host}` : ""}: ${raw}`;
  }
  if (
    /550|553|sender|from address|not owned|recipient address rejected/i.test(raw)
  ) {
    return `The SMTP server rejected the sender or recipient address: ${raw}`;
  }
  return raw || "SMTP request failed.";
}
