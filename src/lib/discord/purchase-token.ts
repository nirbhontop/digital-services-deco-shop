import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";

const PURCHASE_TOKEN_KEY = "discord.purchase_token";
// Discord payment-client tokens expire after 60 days. Rotate with a margin so
// a purchase never fails because the token aged out mid-session.
const MAX_TOKEN_AGE_MS = 55 * 24 * 60 * 60 * 1000;
const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface StoredPurchaseToken {
  token: string;
  createdAt: string;
}

function parseStored(raw: string): StoredPurchaseToken | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.token !== "string" || typeof record.createdAt !== "string") {
      return null;
    }
    return { token: record.token, createdAt: record.createdAt };
  } catch {
    return null;
  }
}

/**
 * Returns the persistent payment-client UUIDv4 sent as `purchase_token`.
 *
 * - When DISCORD_PURCHASE_TOKEN is configured it is used verbatim.
 * - Otherwise a UUIDv4 is generated once, persisted in AppSetting and reused
 *   for every purchase until it approaches Discord's 60-day expiry, at which
 *   point it is rotated and saved again.
 */
export async function resolveDiscordPurchaseToken(
  envToken?: string,
): Promise<string> {
  const configured = envToken?.trim();
  if (configured) return configured;

  const existing = await prisma.appSetting.findUnique({
    where: { key: PURCHASE_TOKEN_KEY },
  });
  if (existing) {
    const parsed = parseStored(existing.value);
    if (parsed && UUID_V4_RE.test(parsed.token)) {
      const createdAtMs = Date.parse(parsed.createdAt);
      if (
        Number.isFinite(createdAtMs) &&
        Date.now() - createdAtMs < MAX_TOKEN_AGE_MS
      ) {
        return parsed.token;
      }
    }
  }

  const token = randomUUID();
  const value = JSON.stringify({ token, createdAt: new Date().toISOString() });
  await prisma.appSetting.upsert({
    where: { key: PURCHASE_TOKEN_KEY },
    update: { value },
    create: { key: PURCHASE_TOKEN_KEY, value },
  });
  return token;
}
