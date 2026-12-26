import { z } from "zod";
import { prisma } from "./prisma";
import { DEFAULT_CATALOG_SOURCE_URL, performSync } from "./sync";
import type { CatalogSyncStatusDTO, SyncResult } from "./types";

/**
 * Automatic catalogue refresh. The embedded worker (and `npm run worker`)
 * checks the public collectibles feed on a fixed interval and inserts any new
 * SKUs; existing rows are never rewritten. Run history is kept in AppSetting
 * (`catalog.sync_state_v1`) and shown in /admin/settings.
 */

export const CATALOG_SYNC_STATE_KEY = "catalog.sync_state_v1";
export const DEFAULT_CATALOG_SYNC_INTERVAL_MS = 15 * 60_000;
export const MIN_CATALOG_SYNC_INTERVAL_MS = 60_000;
export const MAX_CATALOG_SYNC_INTERVAL_MS = 24 * 60 * 60_000;

const syncResultSchema = z.object({
  added: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative().default(0),
  total: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  syncedAt: z.string(),
});

const syncStateSchema = z.object({
  lastAttemptAt: z.string().nullable().default(null),
  lastSuccessAt: z.string().nullable().default(null),
  lastResult: syncResultSchema.nullable().default(null),
  lastError: z.string().nullable().default(null),
});

type CatalogSyncState = z.infer<typeof syncStateSchema>;

export interface CatalogSyncConfig {
  enabled: boolean;
  intervalMs: number;
  sourceUrl: string;
}

/** Environmental schedule: CATALOG_AUTO_SYNC, CATALOG_SYNC_INTERVAL_MS, DISCORD_SHOP_SOURCE_URL. */
export function getCatalogSyncConfig(): CatalogSyncConfig {
  const rawAuto = process.env.CATALOG_AUTO_SYNC?.trim().toLowerCase();
  const enabled = rawAuto !== "false" && rawAuto !== "0" && rawAuto !== "off";
  const rawInterval = process.env.CATALOG_SYNC_INTERVAL_MS?.trim();
  const parsed = rawInterval ? Number(rawInterval) : NaN;
  const intervalMs =
    Number.isFinite(parsed) && parsed > 0
      ? Math.min(
          Math.max(Math.floor(parsed), MIN_CATALOG_SYNC_INTERVAL_MS),
          MAX_CATALOG_SYNC_INTERVAL_MS,
        )
      : DEFAULT_CATALOG_SYNC_INTERVAL_MS;
  const sourceUrl =
    process.env.DISCORD_SHOP_SOURCE_URL?.trim() || DEFAULT_CATALOG_SOURCE_URL;
  return { enabled, intervalMs, sourceUrl };
}

function emptyState(): CatalogSyncState {
  return {
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastResult: null,
    lastError: null,
  };
}

async function readState(): Promise<CatalogSyncState> {
  const row = await prisma.appSetting.findUnique({
    where: { key: CATALOG_SYNC_STATE_KEY },
  });
  if (!row) return emptyState();
  try {
    const parsed = syncStateSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : emptyState();
  } catch {
    return emptyState();
  }
}

async function writeState(state: CatalogSyncState): Promise<void> {
  const value = JSON.stringify(state);
  await prisma.appSetting.upsert({
    where: { key: CATALOG_SYNC_STATE_KEY },
    update: { value },
    create: { key: CATALOG_SYNC_STATE_KEY, value },
  });
}

let inFlight: Promise<SyncResult> | null = null;

export function isCatalogSyncRunning(): boolean {
  return inFlight !== null;
}

async function performTracked(attemptAt: string): Promise<SyncResult> {
  try {
    const result = await performSync();
    await writeState({
      lastAttemptAt: attemptAt,
      lastSuccessAt: result.syncedAt,
      lastResult: result,
      lastError: null,
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const previous = await readState().catch(() => emptyState());
    await writeState({
      lastAttemptAt: attemptAt,
      lastSuccessAt: previous.lastSuccessAt,
      lastResult: previous.lastResult,
      lastError: message,
    }).catch(() => undefined);
    throw error;
  }
}

async function runTrackedSync(): Promise<SyncResult> {
  if (inFlight) return inFlight;
  const attemptAt = new Date().toISOString();
  const run = performTracked(attemptAt);
  inFlight = run;
  try {
    return await run;
  } finally {
    if (inFlight === run) inFlight = null;
  }
}

/**
 * Runs a sync immediately (manual admin trigger or /api/sync) and records the
 * outcome in AppSetting. Throws SyncError on failure so API callers can map
 * the status/code, while the failure is still visible in sync status.
 */
export async function runCatalogSyncTracked(): Promise<SyncResult> {
  return runTrackedSync();
}

/**
 * Scheduled check: returns null when auto-sync is disabled, a run is already
 * in flight, or the last attempt is still inside the interval window.
 */
export async function runCatalogSyncIfDue(
  nowMs: number = Date.now(),
): Promise<SyncResult | null> {
  const config = getCatalogSyncConfig();
  if (!config.enabled || inFlight) return null;
  const state = await readState();
  const lastAttempt = state.lastAttemptAt
    ? Date.parse(state.lastAttemptAt)
    : NaN;
  if (Number.isFinite(lastAttempt) && nowMs - lastAttempt < config.intervalMs) {
    return null;
  }
  try {
    const result = await runTrackedSync();
    console.log(
      `[catalog-sync] checked ${config.sourceUrl}: added=${result.added} matched=${result.matched} total=${result.total} skipped=${result.skipped}`,
    );
    return result;
  } catch (error) {
    console.error(
      "[catalog-sync] check failed:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/** Browser-safe snapshot for /admin/settings. */
export async function getCatalogSyncStatus(): Promise<CatalogSyncStatusDTO> {
  const config = getCatalogSyncConfig();
  const state = await readState();
  const running = inFlight !== null;
  let nextRunAt: string | null = null;
  if (config.enabled && !running) {
    const now = Date.now();
    const base = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : NaN;
    const next = Number.isFinite(base) ? base + config.intervalMs : now;
    nextRunAt = new Date(Math.max(next, now)).toISOString();
  }
  return {
    enabled: config.enabled,
    sourceUrl: config.sourceUrl,
    intervalMinutes: Math.round(config.intervalMs / 60_000),
    running,
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessAt: state.lastSuccessAt,
    lastResult: state.lastResult,
    lastError: state.lastError,
    nextRunAt,
  };
}
