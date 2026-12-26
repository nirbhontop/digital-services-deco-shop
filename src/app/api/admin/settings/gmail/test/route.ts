import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import {
  isValidGmailAppPassword,
  normalizeGmailAddress,
  normalizeGmailAppPassword,
} from "@/lib/gmail";
import {
  describeGmailError,
  GmailNotificationProvider,
} from "@/lib/notifications/gmail-provider";
import { getRuntimeSettings } from "@/lib/settings";
import type { GmailTestDTO } from "@/lib/types";
import { gmailTestSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST /api/admin/settings/gmail/test
 *
 * Verifies the Gmail address + 16-character Google app password (typed in the
 * request body if freshly entered, otherwise the saved/env values) by logging
 * in to smtp.gmail.com and sending a short test email to that same address.
 * Read-only for shop data; sends exactly one test message.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(
      auth.status,
      auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
      auth.error,
    );
  }
  const parsed = await parseJsonBody(request, gmailTestSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const saved = await getRuntimeSettings();
    const rawUser = parsed.data.gmailUser?.trim() || saved.gmailUser;
    const user = normalizeGmailAddress(rawUser);
    if (!user) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter a valid Gmail address first.",
        { gmailUser: "Enter a valid Gmail address like yourshop@gmail.com." },
      );
    }
    const typedPassword = parsed.data.gmailAppPassword?.trim() ?? "";
    const appPassword = typedPassword
      ? normalizeGmailAppPassword(typedPassword)
      : saved.gmailAppPassword;
    if (!isValidGmailAppPassword(appPassword)) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter the 16-character Google app password first.",
        {
          gmailAppPassword:
            "Google app passwords are 16 letters/digits (spaces between the groups are fine).",
        },
      );
    }

    const provider = new GmailNotificationProvider(user, appPassword);
    try {
      await provider.sendTest(user);
    } catch (error) {
      console.error(
        "[api/admin/settings/gmail/test] send failed:",
        error instanceof Error ? error.message : error,
      );
      return jsonError(
        502,
        "GMAIL_TEST_FAILED",
        describeGmailError(error),
      );
    }

    const result: GmailTestDTO = {
      ok: true,
      to: user,
      message: `Test email sent to ${user}. Check the inbox (and spam) for a message from ${BRAND.name}.`,
    };
    return jsonOk(result);
  } catch (error) {
    console.error("[api/admin/settings/gmail/test] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not test the Gmail settings.");
  }
}
