import { getRuntimeSettings } from "../settings";
import type { FulfillmentAdapter } from "./adapter";
import { ManualQueueAdapter } from "./manual-queue";
import { MemuWorkerAdapter } from "./memu-worker";

export type { FulfillmentAdapter, FulfillmentOrderContext, FulfillmentResult } from "./adapter";

/**
 * Resolves the active fulfillment adapter: the Admin → Settings choice when
 * saved, otherwise FULFILLMENT_ADAPTER from .env.
 * - manual_queue : paid orders wait in /admin/orders for operator delivery
 * - memu_worker  : paid orders queue for the MEmu + Google Play worker
 */
export async function getFulfillmentAdapter(): Promise<FulfillmentAdapter> {
  const settings = await getRuntimeSettings();
  switch (settings.fulfillmentAdapter) {
    case "memu_worker":
      return new MemuWorkerAdapter();
    case "manual_queue":
    default:
      return new ManualQueueAdapter();
  }
}

/** Best-effort adapter name for UI display; never throws on bad config. */
export async function getFulfillmentAdapterName(): Promise<string> {
  try {
    return (await getFulfillmentAdapter()).name;
  } catch {
    return "manual_queue";
  }
}
