import { prisma } from "@/lib/prisma";
import { errorResponse, jsonResponse, readJsonObject } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { serializePriceRule } from "@/lib/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CENTS = 100_000_000; // $1,000,000.00
const MAX_LABEL_LENGTH = 40;

/**
 * GET /api/admin/price-rules
 * Header: x-admin-api-key: <ADMIN_API_KEY>
 */
export async function GET(request: Request): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }

  try {
    const rules = await prisma.priceRule.findMany({
      orderBy: { officialPriceCents: "asc" },
    });
    return jsonResponse({ rules: rules.map(serializePriceRule) });
  } catch (error) {
    console.error("[admin/price-rules] read failed", error);
    return errorResponse(500, "Could not load price rules.");
  }
}

/**
 * PATCH /api/admin/price-rules
 * Header: x-admin-api-key: <ADMIN_API_KEY>
 * Body:   { officialPriceCents: number, customPriceCents: number, label?: string | null }
 *
 * Upserts the global mapping for one official price tier. Set label to null
 * (or omit it) to fall back to formatted customPriceCents in the UI.
 */
export async function PATCH(request: Request): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorResponse(400, "Request body must be a JSON object.");
  }

  const details: Record<string, string> = {};

  const officialPriceCents = body.officialPriceCents;
  if (
    typeof officialPriceCents !== "number" ||
    !Number.isSafeInteger(officialPriceCents) ||
    officialPriceCents <= 0 ||
    officialPriceCents > MAX_CENTS
  ) {
    details.officialPriceCents =
      "Required. Must be a positive integer amount in cents (e.g. 499).";
  }

  const customPriceCents = body.customPriceCents;
  if (
    typeof customPriceCents !== "number" ||
    !Number.isSafeInteger(customPriceCents) ||
    customPriceCents < 0 ||
    customPriceCents > MAX_CENTS
  ) {
    details.customPriceCents =
      "Required. Must be a non-negative integer amount in cents (e.g. 250).";
  }

  let label: string | null | undefined;
  if ("label" in body) {
    if (body.label === null || body.label === undefined) {
      label = null;
    } else if (typeof body.label === "string") {
      const trimmed = body.label.trim();
      if (trimmed.length > MAX_LABEL_LENGTH) {
        details.label = `Label must be at most ${MAX_LABEL_LENGTH} characters.`;
      } else {
        label = trimmed.length > 0 ? trimmed : null;
      }
    } else {
      details.label = "Must be a string or null.";
    }
  }

  if (Object.keys(details).length > 0) {
    return errorResponse(400, "Invalid price rule payload.", { details });
  }

  const official = officialPriceCents as number;
  const custom = customPriceCents as number;

  try {
    const rule = await prisma.priceRule.upsert({
      where: { officialPriceCents: official },
      update: {
        customPriceCents: custom,
        ...(label !== undefined ? { label } : {}),
      },
      create: {
        officialPriceCents: official,
        customPriceCents: custom,
        label: label ?? null,
      },
    });
    return jsonResponse({ rule: serializePriceRule(rule) });
  } catch (error) {
    console.error("[admin/price-rules] update failed", error);
    return errorResponse(500, "Could not update the price rule.");
  }
}
