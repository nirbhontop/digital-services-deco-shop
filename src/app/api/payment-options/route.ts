import { NextResponse } from "next/server";
import { getPaymentProviderInfo } from "@/lib/payment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/payment-options
 * Browser-safe payment rail metadata: active provider name, mode, fallback and
 * the explicit (asset, network) pairs currently supported. No secrets.
 */
export async function GET(): Promise<Response> {
  try {
    const info = await getPaymentProviderInfo();
    return NextResponse.json(
      {
        provider: info.provider,
        mode: info.mode,
        fallback: info.fallback,
        configured: info.configured,
        assets: info.assets,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[api/payment-options] failed", error);
    return NextResponse.json(
      { error: "Could not load payment options." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
