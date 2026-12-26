import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import {
  DiscordAccountError,
  getDiscordAccount,
  listDiscordPaymentSources,
} from "@/lib/discord/account-client";
import {
  DEFAULT_DISCORD_API_BASE,
  getRuntimeSettings,
} from "@/lib/settings";
import type {
  DiscordAccountTestDTO,
  DiscordPaymentSourceDTO,
} from "@/lib/types";
import { discordTestSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * POST /api/admin/settings/discord/test
 *
 * Verifies the Discord account token (from the request body if freshly typed,
 * otherwise the saved/env token) against GET /users/@me and lists the saved
 * payment sources (cards) so the operator can pick one for gift purchases.
 * Read-only: never purchases anything.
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
  const parsed = await parseJsonBody(request, discordTestSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const saved = await getRuntimeSettings();
    const overrideToken = parsed.data.discordAccountToken?.trim() ?? "";
    const token = overrideToken || saved.discordAccountToken;
    if (!token) {
      return jsonError(
        400,
        "DISCORD_TOKEN_MISSING",
        "Enter the Discord account token first.",
        { discordAccountToken: "Discord account token is required." },
      );
    }

    const baseUrlRaw =
      parsed.data.discordApiBaseUrl?.trim() ||
      saved.discordApiBaseUrl ||
      DEFAULT_DISCORD_API_BASE;
    if (!isHttpUrl(baseUrlRaw)) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Discord API base URL must be an http(s) URL.",
        {
          discordApiBaseUrl:
            "Enter an http(s) URL or leave empty for https://discord.com/api/v9.",
        },
      );
    }
    const baseUrl = baseUrlRaw.replace(/\/+$/, "");

    let account;
    try {
      account = await getDiscordAccount(token, baseUrl, { timeoutMs: 10_000 });
    } catch (error) {
      if (error instanceof DiscordAccountError) {
        return jsonError(
          502,
          "DISCORD_ACCOUNT_CHECK_FAILED",
          error.message,
        );
      }
      throw error;
    }

    let paymentSources: DiscordPaymentSourceDTO[] = [];
    let sourcesError: string | null = null;
    try {
      paymentSources = await listDiscordPaymentSources(token, baseUrl, {
        timeoutMs: 10_000,
      });
    } catch (error) {
      if (error instanceof DiscordAccountError) {
        sourcesError = error.message;
      } else {
        throw error;
      }
    }

    const result: DiscordAccountTestDTO = {
      account,
      paymentSources,
      sourcesError,
    };
    return jsonOk(result);
  } catch (error) {
    console.error("[api/admin/settings/discord/test] failed", error);
    return jsonError(
      500,
      "INTERNAL_ERROR",
      "Could not test the Discord account.",
    );
  }
}
