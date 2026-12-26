import { getRuntimeSettings } from "../settings";
import type { FulfillmentAdapter } from "./adapter";
import { DiscordGiftAdapter } from "./discord-gift";
import { ManualQueueAdapter } from "./manual-queue";

export type { FulfillmentAdapter, FulfillmentOrderContext, FulfillmentResult } from "./adapter";

/**
 * Resolves the active fulfillment adapter: the Admin → Settings choice when
 * saved, otherwise FULFILLMENT_ADAPTER from .env.
 * - manual_queue : paid orders wait in /admin/orders for manual delivery
 * - discord_gift : paid orders automatically buy the SKU as a Discord gift
 */
export async function getFulfillmentAdapter(): Promise<FulfillmentAdapter> {
  const settings = await getRuntimeSettings();
  switch (settings.fulfillmentAdapter) {
    case "discord_gift":
      return new DiscordGiftAdapter();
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
