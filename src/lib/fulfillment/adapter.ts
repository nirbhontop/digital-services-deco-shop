export interface FulfillmentOrderContext {
  id: string;
  orderNumber: string;
  buyerEmail: string;
  txid: string | null;
  operatorNote: string | null;
  /** Operator acknowledged that a previous purchase attempt has unknown outcome. */
  allowUnknownOutcome?: boolean;
  product: {
    id: string;
    slug: string;
    sku: string;
    name: string;
    category: string;
  };
}

export interface FulfillmentResult {
  /** Either keep the order in the operator queue or deliver immediately. */
  status: "pending_fulfillment" | "delivered";
  /** Plain delivery link/code; encrypted by the orchestrator before storage. */
  payload?: string;
  /** Human-readable note recorded in FulfillmentLog. */
  note?: string;
}

/**
 * Decoupled fulfilment boundary. Adapters receive a paid order and decide
 * whether to deliver immediately or hand it to the operator queue.
 */
export interface FulfillmentAdapter {
  readonly name: string;
  fulfill(order: FulfillmentOrderContext): Promise<FulfillmentResult>;
}
