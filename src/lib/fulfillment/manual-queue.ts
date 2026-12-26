import type {
  FulfillmentAdapter,
  FulfillmentOrderContext,
  FulfillmentResult,
} from "./adapter";

/**
 * Built-in adapter: paid orders are queued for the operator console at
 * /admin/orders, where a delivery link/code is pasted and the order is marked
 * delivered. This is also the safe fallback for any external adapter failure.
 */
export class ManualQueueAdapter implements FulfillmentAdapter {
  readonly name = "manual_queue";

  async fulfill(order: FulfillmentOrderContext): Promise<FulfillmentResult> {
    return {
      status: "pending_fulfillment",
      note: `Queued for manual fulfillment (${order.orderNumber}).`,
    };
  }
}
