import type {
  FulfillmentAdapter,
  FulfillmentOrderContext,
  FulfillmentResult,
} from "./adapter";

/**
 * Automated fulfillment through the MEmu/uiautomator2 worker fleet.
 *
 * The paid order is queued in `pending_fulfillment`; a worker on the Windows
 * RDP host claims it via `/api/admin/worker/heartbeat`, buys the collectible
 * as a Discord gift inside the Discord Android app using the Google Play
 * payment method saved on the emulator, extracts the gift link, and posts it
 * back to `/api/admin/worker/deliver`. Delivery then triggers the buyer
 * receipt (Hostinger SMTP, Gmail or console).
 */
export class MemuWorkerAdapter implements FulfillmentAdapter {
  readonly name = "memu_worker";

  async fulfill(order: FulfillmentOrderContext): Promise<FulfillmentResult> {
    return {
      status: "pending_fulfillment",
      note: `Queued for the MEmu Google Play worker (${order.orderNumber}).`,
    };
  }
}
