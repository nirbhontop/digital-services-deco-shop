import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { SmtpNotificationProvider } from "@/lib/notifications/smtp-provider";
import { getRuntimeSettings } from "@/lib/settings";
import {
  describeSmtpError,
  extractEmailAddress,
  isValidSmtpPort,
  isValidSmtpUser,
  normalizeSmtpFrom,
  normalizeSmtpHost,
  resolveSmtpFrom,
} from "@/lib/smtp";
import type { SmtpTestDTO } from "@/lib/types";
import { smtpTestSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST /api/admin/settings/smtp/test
 *
 * Verifies the Hostinger (or custom) SMTP host, port, username and password
 * (typed in the request body when present, otherwise saved/env values) by
 * sending one short test email to the SMTP mailbox address itself.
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
  const parsed = await parseJsonBody(request, smtpTestSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const saved = await getRuntimeSettings();
    const rawHost = parsed.data.smtpHost?.trim() || saved.smtpHost;
    const host = normalizeSmtpHost(rawHost);
    if (!host) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter a valid SMTP host first.",
        { smtpHost: "Use smtp.hostinger.com for Hostinger email." },
      );
    }
    const port = parsed.data.smtpPort ?? saved.smtpPort;
    if (!isValidSmtpPort(port)) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "SMTP port must be between 1 and 65535.",
        { smtpPort: "Use 465 with SSL/TLS on, or 587 with SSL/TLS off (STARTTLS)." },
      );
    }
    const secure = parsed.data.smtpSecure ?? saved.smtpSecure;
    const rawUser = parsed.data.smtpUser?.trim() || saved.smtpUser;
    if (!isValidSmtpUser(rawUser)) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter the full Hostinger mailbox email address as the SMTP username.",
        { smtpUser: "Example: no-reply@yourdomain.com" },
      );
    }
    const user = rawUser.trim();
    const typedPassword = parsed.data.smtpPassword?.trim() ?? "";
    const password = typedPassword || saved.smtpPassword;
    if (!password) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter the Hostinger mailbox password (or app password) first.",
        {
          smtpPassword:
            "Use the mailbox password from Hostinger hPanel → Emails → Manage mailbox, or its app password.",
        },
      );
    }
    const rawFrom = parsed.data.smtpFrom?.trim() ?? saved.smtpFrom;
    const normalizedFrom = normalizeSmtpFrom(rawFrom);
    if (normalizedFrom === null) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Enter a valid From header, or leave it empty to use the mailbox address.",
        {
          smtpFrom:
            'Example: "Decor Vault" <no-reply@yourdomain.com>, or leave empty.',
        },
      );
    }
    const from = resolveSmtpFrom(normalizedFrom, user);
    const recipient =
      extractEmailAddress(user) ?? extractEmailAddress(from);
    if (!recipient) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "SMTP username or From header must contain a valid email address.",
        { smtpUser: "Use the full mailbox email address as the username." },
      );
    }

    const provider = new SmtpNotificationProvider({
      host,
      port,
      secure,
      user,
      password,
      from,
    });
    try {
      await provider.sendTest(recipient);
    } catch (error) {
      console.error(
        "[api/admin/settings/smtp/test] send failed:",
        error instanceof Error ? error.message : error,
      );
      return jsonError(
        502,
        "SMTP_TEST_FAILED",
        describeSmtpError(error, host),
      );
    }

    const result: SmtpTestDTO = {
      ok: true,
      to: recipient,
      message: `Test email sent to ${recipient} via ${host}:${port}. Check the inbox (and spam) for a message from ${BRAND.name}.`,
    };
    return jsonOk(result);
  } catch (error) {
    console.error("[api/admin/settings/smtp/test] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not test the SMTP settings.");
  }
}
