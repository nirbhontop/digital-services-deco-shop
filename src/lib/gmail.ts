/**
 * Pure Gmail credential helpers shared by runtime settings, the Gmail
 * notifier and the admin settings API (no nodemailer import here).
 */

export const GMAIL_APP_PASSWORD_LENGTH = 16;
export const GMAIL_APP_PASSWORD_URL = "https://myaccount.google.com/apppasswords";

/** Google shows app passwords spaced in groups of four; strip all whitespace. */
export function normalizeGmailAppPassword(raw: string): string {
  return raw.replace(/\s+/g, "");
}

/** A Google app password is exactly 16 letters/digits once spaces are removed. */
export function isValidGmailAppPassword(raw: string): boolean {
  return /^[A-Za-z0-9]{16}$/.test(normalizeGmailAppPassword(raw));
}

/** Lower-cases and validates a Gmail / Google Workspace sending address. */
export function normalizeGmailAddress(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.length > 254) return null;
  if (/\s/.test(trimmed)) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  return trimmed;
}
