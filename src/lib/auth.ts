import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { jsonError } from "./api";
import { getEnv } from "./env";

// ── Existing API-key auth (admin API routes, sync worker, bot) ─────────────

export type AuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

function constantTimeEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    // Still burn a comparison so length differences are not a fast path.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function getAdminKeyFromRequest(request: Request): string | null {
  const direct =
    request.headers.get("x-admin-api-key") ??
    request.headers.get("x-api-key") ??
    request.headers.get("admin-api-key");
  if (direct && direct.trim().length > 0) return direct.trim();
  return getBearerToken(request);
}

/**
 * Admin endpoints accept the ADMIN_API_KEY in the x-admin-api-key header.
 * Authorization: Bearer <ADMIN_API_KEY> is accepted as a convenience.
 */
export function verifyAdminRequest(request: Request): AuthResult {
  const expected = process.env.ADMIN_API_KEY?.trim();
  if (!expected) {
    return { ok: false, status: 503, error: "Admin API is not configured." };
  }
  const provided = getAdminKeyFromRequest(request);
  if (!provided || !constantTimeEquals(provided, expected)) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }
  return { ok: true };
}

/**
 * /api/sync requires Authorization: Bearer <SYNC_SECRET>.
 * GET requests may additionally use CRON_SECRET so Vercel Cron can call
 * the worker without duplicating secrets.
 */
export function verifySyncRequest(
  request: Request,
  options: { allowCronSecret?: boolean } = {},
): AuthResult {
  const expectedSecrets = [process.env.SYNC_SECRET?.trim()];
  if (options.allowCronSecret) {
    expectedSecrets.push(process.env.CRON_SECRET?.trim());
  }
  const secrets = expectedSecrets.filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );

  if (secrets.length === 0) {
    return { ok: false, status: 503, error: "Sync worker is not configured." };
  }

  const token = getBearerToken(request);
  if (!token) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  const valid = secrets.some((secret) => constantTimeEquals(token, secret));
  return valid ? { ok: true } : { ok: false, status: 401, error: "Unauthorized." };
}

// ── Operator console login sessions (/admin/login, /admin/orders) ──────────

export const ADMIN_SESSION_COOKIE = "deco_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;

export interface AdminSession {
  username: string;
  expiresAt: number;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function digestEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/** Constant-time check of the configured operator credentials. */
export function verifyAdminCredentials(
  username: string,
  password: string,
): boolean {
  const env = getEnv();
  const usernameOk = digestEqual(username, env.ADMIN_USERNAME);
  const passwordOk = digestEqual(password, env.ADMIN_PASSWORD);
  return usernameOk && passwordOk;
}

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

/** Issues a stateless, HMAC-signed admin session token. */
export function createAdminSessionToken(
  username: string,
  nowMs: number = Date.now(),
): string {
  const env = getEnv();
  const expiresAt = Math.floor(nowMs / 1000) + ADMIN_SESSION_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ sub: username, exp: expiresAt }),
    "utf8",
  ).toString("base64url");
  const signature = signPayload(payload, env.ADMIN_SESSION_SECRET);
  return `v1.${payload}.${signature}`;
}

/** Verifies signature and expiry of an admin session token. */
export function verifyAdminSessionToken(
  token: string | null | undefined,
  nowMs: number = Date.now(),
): AdminSession | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const payload = parts[1];
  const signature = parts[2];
  if (!payload || !signature) return null;

  const expected = signPayload(payload, getEnv().ADMIN_SESSION_SECRET);
  const providedBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { sub?: unknown; exp?: unknown };
    if (typeof parsed.sub !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp * 1000 <= nowMs) return null;
    return { username: parsed.sub, expiresAt: parsed.exp * 1000 };
  } catch {
    return null;
  }
}

export function getAdminSession(request: NextRequest): AdminSession | null {
  return verifyAdminSessionToken(
    request.cookies.get(ADMIN_SESSION_COOKIE)?.value,
  );
}

function getCookieFromRequest(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const piece of header.split(";")) {
    const index = piece.indexOf("=");
    if (index < 0) continue;
    if (piece.slice(0, index).trim() !== name) continue;
    const raw = piece.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Admin access for management endpoints used by both the operator console
 * (session cookie) and automation/bot callers (ADMIN_API_KEY header or bearer).
 * An explicit API key header is always validated as a key; otherwise the
 * signed admin session cookie is checked.
 */
export function verifyAdminAccess(request: Request): AuthResult {
  const hasExplicitKey = Boolean(
    request.headers.get("x-admin-api-key") ??
      request.headers.get("x-api-key") ??
      request.headers.get("admin-api-key") ??
      request.headers.get("authorization"),
  );
  if (hasExplicitKey) return verifyAdminRequest(request);

  const session = verifyAdminSessionToken(
    getCookieFromRequest(request, ADMIN_SESSION_COOKIE),
  );
  if (session) return { ok: true };
  return { ok: false, status: 401, error: "Unauthorized." };
}

/** Guard for /api/admin/orders* routes. 401 JSON when the cookie is missing. */
export function requireAdminSession(
  request: NextRequest,
):
  | { ok: true; session: AdminSession }
  | { ok: false; response: ReturnType<typeof jsonError> } {
  const session = getAdminSession(request);
  if (!session) {
    return {
      ok: false,
      response: jsonError(401, "UNAUTHORIZED", "Authentication required."),
    };
  }
  return { ok: true, session };
}
