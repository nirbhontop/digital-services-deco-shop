import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import {
  getAdminSettings,
  SettingsValidationError,
  updateRuntimeSettings,
} from "@/lib/settings";
import { adminSettingsUpdateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/settings
 *
 * Operator runtime configuration for payments, the MEmu worker fulfillment
 * mode and buyer notifications. Saved SMTP/Gmail passwords are never
 * returned; only whether they are configured and where they came from.
 *
 * Auth: admin session cookie (console) or ADMIN_API_KEY header/bearer.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(
      auth.status,
      auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
      auth.error,
    );
  }
  try {
    return jsonOk(await getAdminSettings());
  } catch (error) {
    console.error("[api/admin/settings] read failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load settings.");
  }
}

/**
 * PATCH /api/admin/settings
 *
 * Partial update; omitted fields keep their saved/env value. Leaving
 * `smtpPassword` or `gmailAppPassword` empty keeps the current secret (send
 * `clearSmtpPassword: true` / `clearGmailAppPassword: true` to remove it).
 * Returns the updated browser-safe settings snapshot.
 */
export async function PATCH(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(
      auth.status,
      auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
      auth.error,
    );
  }
  const parsed = await parseJsonBody(request, adminSettingsUpdateSchema);
  if (!parsed.ok) return parsed.response;

  try {
    return jsonOk(await updateRuntimeSettings(parsed.data));
  } catch (error) {
    if (error instanceof SettingsValidationError) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Some settings need attention.",
        error.details,
      );
    }
    console.error("[api/admin/settings] update failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not save settings.");
  }
}
