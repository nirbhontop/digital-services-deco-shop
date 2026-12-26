export const ORDER_STATUSES = [
  "pending_payment",
  "confirming",
  "paid",
  "pending_fulfillment",
  "delivered",
  "expired",
  "refunded",
] as const;

export type OrderStatusValue = (typeof ORDER_STATUSES)[number];

export const STATUS_LABELS: Record<OrderStatusValue, string> = {
  pending_payment: "Awaiting payment",
  confirming: "Confirming",
  paid: "Paid",
  pending_fulfillment: "Processing fulfillment",
  delivered: "Delivered",
  expired: "Expired",
  refunded: "Refunded",
};

/** Statuses that still expect automatic page polling / background work. */
export function isLiveStatus(status: OrderStatusValue): boolean {
  return (
    status === "pending_payment" ||
    status === "confirming" ||
    status === "paid" ||
    status === "pending_fulfillment"
  );
}

export const TIMELINE_STEPS = [
  { key: "pending_payment", label: "Awaiting payment" },
  { key: "confirming", label: "Confirming" },
  { key: "pending_fulfillment", label: "Processing fulfillment" },
  { key: "delivered", label: "Delivered" },
] as const;

/** Index (0–3) of the active timeline step for a given status. */
export function timelineIndex(status: OrderStatusValue): number {
  switch (status) {
    case "pending_payment":
      return 0;
    case "confirming":
      return 1;
    case "paid":
    case "pending_fulfillment":
      return 2;
    case "delivered":
      return 3;
    case "expired":
    case "refunded":
    default:
      return 0;
  }
}
