import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import {
  litecoinAddressKindLabel,
  validateLitecoinAddress,
} from "@/lib/ltc-address";
import { EsploraClient } from "@/lib/payment/esplora";
import {
  applyRateMarginPercent,
  fetchLtcUsdRate,
  normalizeRateInput,
} from "@/lib/payment/rate";
import {
  DEFAULT_ESPLORA_URL,
  getRuntimeSettings,
} from "@/lib/settings";
import type { WalletTestDTO } from "@/lib/types";
import { walletTestSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST /api/admin/settings/wallet/test
 *
 * Tests the unsaved (or saved) wallet address, rate lookup, and Esplora
 * connection before the operator enables live payments. Read-only: sends no
 * transactions and changes no settings.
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
  const parsed = await parseJsonBody(request, walletTestSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const saved = await getRuntimeSettings();
    const input = parsed.data;
    const walletRaw = input.ltcWalletAddress ?? saved.ltcWalletAddress;
    const rateMode = input.ltcRateMode ?? saved.ltcRateMode;
    const manualRaw = input.ltcManualRate ?? saved.ltcManualRate;
    const marginRaw = input.ltcRateMarginPercent ?? saved.ltcRateMarginPercent;
    const rateUrl = (input.ltcRateUrl ?? saved.ltcRateUrl).trim();
    const esploraUrl = (
      (input.ltcEsploraUrl ?? saved.ltcEsploraUrl).trim() || DEFAULT_ESPLORA_URL
    ).replace(/\/+$/, "");

    const check = validateLitecoinAddress(walletRaw);
    const result: WalletTestDTO = {
      ok: false,
      wallet: {
        valid: check.valid,
        kind: check.valid ? litecoinAddressKindLabel(check.kind) : null,
        error: check.valid ? null : check.error,
        normalized: check.valid ? check.normalized : null,
      },
      rate: null,
      rateError: null,
      esplora: { ok: false, tipHeight: null, error: null },
    };

    if (check.valid) {
      try {
        if (rateMode === "fixed") {
          const manual = normalizeRateInput(manualRaw);
          if (!manual) throw new Error("Enter a valid USD per LTC rate.");
          result.rate = { rateUsdPerLtc: manual, source: "fixed" };
        } else {
          const fetched = await fetchLtcUsdRate({
            customUrl: rateUrl || undefined,
            timeoutMs: 5_000,
          });
          result.rate = {
            rateUsdPerLtc: applyRateMarginPercent(
              fetched.rateUsdPerLtc,
              marginRaw,
            ),
            source: fetched.source,
          };
        }
      } catch (error) {
        result.rateError =
          error instanceof Error ? error.message : "Rate check failed.";
      }

      try {
        const client = new EsploraClient(esploraUrl, { timeoutMs: 6_000 });
        const tipHeight = await client.getTipHeight();
        result.esplora = { ok: true, tipHeight, error: null };
      } catch (error) {
        result.esplora = {
          ok: false,
          tipHeight: null,
          error: error instanceof Error ? error.message : "Explorer check failed.",
        };
      }
    }

    result.ok = result.wallet.valid && result.rate !== null && result.esplora.ok;
    return jsonOk(result);
  } catch (error) {
    console.error("[api/admin/settings/wallet/test] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not test the wallet settings.");
  }
}
