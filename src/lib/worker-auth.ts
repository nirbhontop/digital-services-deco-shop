import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";
import { jsonError, zodDetails } from "./api";

/**
 * Worker API auth: `Authorization: Bearer <ADMIN_API_KEY>` (same constant-time
 * check as /api/admin/*) or an HMAC-SHA256 request signature using
 * WORKER_HMAC_SECRET. Both secrets stay server-side.
 *
 * HMAC headers:
 *   x-worker-id         optional worker identifier (must match body.workerId)
 *   x-worker-timestamp  unix seconds; rejected outside ±300s
 *   x-worker-signature  hex HMAC-SHA256 over `${timestamp}.${rawBody}`
 */

const MAX_CLOCK_SKEW_SECONDS = 300;

function safeEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

function getBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token ? token : null;
}

export interface WorkerAuthSuccess {
  ok: true;
  scheme: "bearer" | "hmac";
  workerId: string | null;
}

export interface WorkerAuthFailure {
  ok: false;
  status: 401 | 503;
  code: string;
  error: string;
}

export function verifyWorkerRequest(
  request: Request,
  rawBody: string,
  nowMs: number = Date.now(),
): WorkerAuthSuccess | WorkerAuthFailure {
  const signature = request.headers.get("x-worker-signature")?.trim();
  const timestamp = request.headers.get("x-worker-timestamp")?.trim();
  const headerWorkerId = request.headers.get("x-worker-id")?.trim() || null;

  if (signature || timestamp) {
    const secret = process.env.WORKER_HMAC_SECRET?.trim();
    if (!secret) {
      return {
        ok: false,
        status: 503,
        code: "WORKER_AUTH_NOT_CONFIGURED",
        error: "Worker HMAC secret is not configured.",
      };
    }
    if (!signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) {
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        error: "Invalid worker signature headers.",
      };
    }
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Math.floor(nowMs / 1000) - ts) > MAX_CLOCK_SKEW_SECONDS) {
      return {
        ok: false,
        status: 401,
        code: "STALE_SIGNATURE",
        error: "Worker signature timestamp is outside the allowed window.",
      };
    }
    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody}`, "utf8")
      .digest("hex");
    const providedHex = signature.toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(providedHex) || !safeEqual(providedHex, expected)) {
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        error: "Invalid worker signature.",
      };
    }
    return { ok: true, scheme: "hmac", workerId: headerWorkerId };
  }

  const expectedKey = process.env.ADMIN_API_KEY?.trim();
  if (!expectedKey) {
    return {
      ok: false,
      status: 503,
      code: "WORKER_AUTH_NOT_CONFIGURED",
      error: "Admin API key is not configured.",
    };
  }
  const bearer = getBearer(request);
  if (!bearer || !safeEqual(bearer, expectedKey)) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      error: "Unauthorized.",
    };
  }
  return { ok: true, scheme: "bearer", workerId: headerWorkerId };
}

export type WorkerBodyResult<T extends ZodTypeAny> =
  | { ok: true; data: z.infer<T>; scheme: "bearer" | "hmac" }
  | { ok: false; response: NextResponse };

/** Reads the raw body, verifies worker auth, then parses strict JSON + schema. */
export async function parseWorkerJsonBody<T extends ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<WorkerBodyResult<T>> {
  const rawBody = await request.text();
  const auth = verifyWorkerRequest(request, rawBody);
  if (!auth.ok) {
    return { ok: false, response: jsonError(auth.status, auth.code, auth.error) };
  }

  let parsedJson: unknown;
  try {
    parsedJson = rawBody.length > 0 ? JSON.parse(rawBody) : null;
  } catch {
    return {
      ok: false,
      response: jsonError(400, "INVALID_JSON", "Request body must be valid JSON."),
    };
  }
  if (parsedJson === null || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    return {
      ok: false,
      response: jsonError(400, "INVALID_JSON", "Request body must be a JSON object."),
    };
  }
  const parsed = schema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonError(
        400,
        "VALIDATION_ERROR",
        "Request validation failed.",
        zodDetails(parsed.error),
      ),
    };
  }
  const bodyWorkerId = (parsed.data as { workerId?: unknown }).workerId;
  if (
    auth.workerId &&
    typeof bodyWorkerId === "string" &&
    bodyWorkerId !== auth.workerId
  ) {
    return {
      ok: false,
      response: jsonError(
        401,
        "WORKER_ID_MISMATCH",
        "x-worker-id header does not match body.workerId.",
      ),
    };
  }
  return { ok: true, data: parsed.data, scheme: auth.scheme };
}
