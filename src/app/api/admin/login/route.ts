import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionToken,
  verifyAdminCredentials,
} from "@/lib/auth";
import { adminLoginSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function prune(now: number): void {
  if (failures.size < 500) return;
  for (const [key, entry] of failures) {
    if (entry.resetAt <= now) failures.delete(key);
  }
}

/**
 * POST /api/admin/login
 * Body: { username, password }. Sets an httpOnly HMAC-signed session cookie.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const parsed = await parseJsonBody(request, adminLoginSchema);
  if (!parsed.ok) return parsed.response;

  const now = Date.now();
  const key = clientKey(request);
  prune(now);
  const entry = failures.get(key);
  if (entry && entry.resetAt > now && entry.count >= MAX_FAILURES) {
    return jsonError(
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many failed sign-in attempts. Try again in a few minutes.",
    );
  }

  if (!verifyAdminCredentials(parsed.data.username, parsed.data.password)) {
    const current = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + WINDOW_MS };
    failures.set(key, { count: current.count + 1, resetAt: current.resetAt });
    return jsonError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid username or password.",
    );
  }

  failures.delete(key);
  const token = createAdminSessionToken(parsed.data.username);
  const response = jsonOk({ ok: true, username: parsed.data.username });
  response.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
  return response;
}
