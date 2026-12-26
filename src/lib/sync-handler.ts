import { NextResponse } from "next/server";
import { errorResponse, jsonResponse } from "./api";
import { performSync, SyncError } from "./sync";
import type { SyncResult } from "./types";

/**
 * Shared response mapper for /api/sync and /api/admin/sync.
 * Upstream problems return a JSON error and never affect cached items.
 */
export async function executeSyncRequest(): Promise<NextResponse<SyncResult | { error: string; code?: string }>> {
  try {
    const result = await performSync();
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof SyncError) {
      return errorResponse(error.status, error.message, { code: error.code });
    }
    console.error("[sync] unexpected failure", error);
    return errorResponse(
      500,
      "Sync failed unexpectedly. Cached items remain available.",
      { code: "SYNC_INTERNAL_ERROR" },
    );
  }
}
