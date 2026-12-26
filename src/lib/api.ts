import { NextResponse } from "next/server";
import type { ZodError, ZodTypeAny, z } from "zod";
import type { ApiErrorBody } from "./types";

export function jsonResponse<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function errorResponse(
  status: number,
  error: string,
  options: { code?: string; details?: Record<string, string> } = {},
): NextResponse<ApiErrorBody> {
  const body: ApiErrorBody = { error };
  if (options.code) body.code = options.code;
  if (options.details && Object.keys(options.details).length > 0) {
    body.details = options.details;
  }
  return jsonResponse(body, status);
}

/**
 * Parses a JSON request body as a plain object. Returns null for malformed
 * JSON, arrays, primitives and empty bodies.
 */
export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// ── Order / checkout route helpers ──────────────────────────────────────────
// Mirror errorResponse's shape: `{ error, code?, details? }`, no-store.

export function jsonOk<T>(data: T, status = 200): NextResponse<T> {
  return jsonResponse(data, status);
}

export function jsonError(
  status: number,
  code: string,
  error: string,
  details?: Record<string, string>,
): NextResponse<ApiErrorBody> {
  return errorResponse(status, error, { code, details });
}

/** Flattens a ZodError into a compact `{ field: firstMessage }` map. */
export function zodDetails(error: ZodError): Record<string, string> {
  const flat = error.flatten();
  const details: Record<string, string> = {};
  for (const [key, messages] of Object.entries(flat.fieldErrors)) {
    const first = Array.isArray(messages) ? messages[0] : undefined;
    if (first) details[key] = first;
  }
  if (flat.formErrors[0] && Object.keys(details).length === 0) {
    details.body = flat.formErrors[0];
  }
  return details;
}

type ParseResult<T extends ZodTypeAny> =
  | { ok: true; data: z.infer<T> }
  | { ok: false; response: NextResponse<ApiErrorBody> };

/** Reads, parses and strictly validates a JSON request body. */
export async function parseJsonBody<T extends ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<ParseResult<T>> {
  const raw = await readJsonObject(request);
  if (raw === null) {
    return {
      ok: false,
      response: jsonError(400, "INVALID_JSON", "Request body must be a JSON object."),
    };
  }
  const parsed = schema.safeParse(raw);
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
  return { ok: true, data: parsed.data };
}

/** Strictly validates URL search params (single string values). */
export function parseSearchParams<T extends ZodTypeAny>(
  searchParams: URLSearchParams,
  schema: T,
): ParseResult<T> {
  const raw: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    raw[key] = value;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonError(
        400,
        "VALIDATION_ERROR",
        "Query validation failed.",
        zodDetails(parsed.error),
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Strictly validates dynamic route params. */
export function parseRouteParams<T extends ZodTypeAny>(
  params: unknown,
  schema: T,
): ParseResult<T> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonError(
        400,
        "VALIDATION_ERROR",
        "Invalid route parameters.",
        zodDetails(parsed.error),
      ),
    };
  }
  return { ok: true, data: parsed.data };
}
