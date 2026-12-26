import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getEnv } from "./env";

const PAYLOAD_VERSION = "v1";

function getKey(): Buffer {
  const key = Buffer.from(getEnv().PAYLOAD_ENCRYPTION_KEY, "hex");
  if (key.length !== 32) {
    throw new Error("PAYLOAD_ENCRYPTION_KEY must decode to 32 bytes.");
  }
  return key;
}

/**
 * Encrypts a delivery payload (link or code) with AES-256-GCM.
 * Output format: `v1.<iv>.<authTag>.<ciphertext>` (base64url segments).
 */
export function encryptDeliveryPayload(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    PAYLOAD_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** Decrypts a stored delivery payload. Throws on malformed or tampered data. */
export function decryptDeliveryPayload(stored: string): string {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== PAYLOAD_VERSION) {
    throw new Error("Unsupported delivery payload format.");
  }
  const ivPart = parts[1];
  const tagPart = parts[2];
  const cipherPart = parts[3];
  if (!ivPart || !tagPart || !cipherPart) {
    throw new Error("Incomplete delivery payload.");
  }
  const iv = Buffer.from(ivPart, "base64url");
  const authTag = Buffer.from(tagPart, "base64url");
  const ciphertext = Buffer.from(cipherPart, "base64url");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid delivery payload parameters.");
  }
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}

/** Like decryptDeliveryPayload, but returns null instead of throwing. */
export function safeDecryptDeliveryPayload(
  stored: string | null | undefined,
): string | null {
  if (!stored) return null;
  try {
    return decryptDeliveryPayload(stored);
  } catch (error) {
    console.error("[crypto] failed to decrypt delivery payload", error);
    return null;
  }
}

/**
 * Server-side secrets stored in AppSetting (e.g. the Discord account token)
 * use the same authenticated AES-256-GCM envelope as delivery payloads.
 */
export function encryptSecret(plaintext: string): string {
  return encryptDeliveryPayload(plaintext);
}

export function decryptSecret(stored: string): string {
  return decryptDeliveryPayload(stored);
}

/** Masks an email for display on public order pages: `j•••@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return "•••";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}${"•".repeat(Math.min(4, Math.max(2, local.length - 1)))}@${domain}`;
}
