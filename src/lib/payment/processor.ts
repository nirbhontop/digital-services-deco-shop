import {
  Prisma,
  type Order,
  type OrderStatus,
  type PaymentTransaction,
} from "@prisma/client";
import { queueFulfillment } from "../fulfillment/queue";
import { ltcToSats, satsToLtc } from "../ltc";
import { prisma } from "../prisma";
import { withRetry } from "../tx";

export class PaymentProcessingError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PaymentProcessingError";
    this.status = status;
    this.code = code;
  }
}

export interface LtcWebhookInput {
  txid: string;
  toAddress: string;
  amountLtc: string;
  confirmations: number;
  eventId?: string;
}

export interface LtcWebhookResult {
  matched: boolean;
  duplicate: boolean;
  credited: boolean;
  underpaid: boolean;
  orderId: string | null;
  orderNumber: string | null;
  status: OrderStatus | null;
  confirmations: number | null;
  requiredConfirmations: number | null;
  message: string;
}

type TxOutcome =
  | { kind: "unmatched" }
  | {
      kind: "processed";
      orderId: string;
      orderNumber: string;
      status: OrderStatus;
      confirmations: number;
      requiredConfirmations: number;
      duplicate: boolean;
      credited: boolean;
      underpaid: boolean;
      becamePaid: boolean;
      message: string;
    };

const FINALIZED_STATUSES: readonly OrderStatus[] = [
  "paid",
  "pending_fulfillment",
  "delivered",
  "refunded",
];

/**
 * Finds the order an incoming payment observation belongs to.
 *
 * - A txid already in the ledger always maps back to its order so
 *   confirmation updates stay stable.
 * - Sandbox orders have a unique deposit address, so the address alone matches.
 * - Live orders all pay the operator's single wallet address and are matched
 *   by exact expected amount (each open order gets a unique satoshi amount):
 *   active orders first, then the most recent expired order (late payment),
 *   then a finalized order so an extra transaction is recorded uncredited.
 */
async function findObservedOrder(
  tx: Prisma.TransactionClient,
  txid: string,
  toAddress: string,
  amountSats: bigint,
): Promise<{
  order: Order;
  existingTransaction: PaymentTransaction | null;
  reuseConflict: boolean;
} | null> {
  // Legacy LTC rail: look up the LTC ledger entry for this txid. Other
  // networks/providers can legitimately share the same 64-hex txid value.
  const existingTransaction = await tx.paymentTransaction.findFirst({
    where: { txid, network: "LTC" },
  });
  if (existingTransaction) {
    const order = await tx.order.findUnique({
      where: { id: existingTransaction.orderId },
    });
    if (!order) return null;
    // A txid already in the ledger belongs to its original order. An
    // observation pointing at a different deposit address or amount is a
    // reused/contradictory txid, not a confirmation update for that order.
    const reuseConflict =
      existingTransaction.address.toLowerCase() !== toAddress.toLowerCase() ||
      existingTransaction.amountLtc.toFixed(8) !== satsToLtc(amountSats);
    return { order, existingTransaction, reuseConflict };
  }

  const candidates = await tx.order.findMany({
    where: { ltcAddress: toAddress },
    orderBy: { createdAt: "asc" },
  });
  if (candidates.length === 0) return null;
  if (candidates.length === 1) {
    return { order: candidates[0]!, existingTransaction: null, reuseConflict: false };
  }

  const exact = candidates.filter((candidate) => {
    const expected = ltcToSats(candidate.expectedLtcAmount.toFixed(8));
    return expected !== null && expected === amountSats;
  });
  if (exact.length === 0) return null;

  const active = exact.filter(
    (candidate) =>
      candidate.status === "pending_payment" || candidate.status === "confirming",
  );
  if (active.length > 0) {
    return { order: active[0]!, existingTransaction: null, reuseConflict: false };
  }
  const expired = exact.filter((candidate) => candidate.status === "expired");
  if (expired.length > 0) {
    return {
      order: expired[expired.length - 1]!,
      existingTransaction: null,
      reuseConflict: false,
    };
  }
  return {
    order: exact[exact.length - 1]!,
    existingTransaction: null,
    reuseConflict: false,
  };
}

/**
 * Applies one LTC payment observation (txid, address, amount, confirmations)
 * to the matching order.
 *
 * Guarantees:
 * - The ledger has a UNIQUE txid and the whole flow runs in a transaction that
 *   retries on write contention, so concurrent/duplicate webhooks cannot
 *   credit an order twice (the retried attempt re-reads the committed state).
 * - The received amount is credited exactly once (when the txid is first
 *   attached to the order and covers the locked quote).
 * - Confirmations progress independently: pending_payment -> confirming ->
 *   paid -> pending_fulfillment (fulfillment adapter runs once).
 * - Underpayments are logged but never credited or transitioned.
 */
export async function processLtcWebhook(
  input: LtcWebhookInput,
): Promise<LtcWebhookResult> {
  const txid = input.txid.toLowerCase();
  const amountSats = ltcToSats(input.amountLtc);
  if (amountSats === null || amountSats <= 0n) {
    throw new PaymentProcessingError(
      400,
      "INVALID_AMOUNT",
      "amountLtc must be a positive LTC amount.",
    );
  }
  const observedConfirmations = Math.max(0, input.confirmations);

  const outcome: TxOutcome = await withRetry(() =>
    prisma.$transaction(
    async (tx): Promise<TxOutcome> => {
      // SQLite serializes writers: the ledger's unique txid plus an explicit
      // txid/status check re-read on retry keep this exactly-once.
      const found = await findObservedOrder(
        tx,
        txid,
        input.toAddress,
        amountSats,
      );
      if (!found) return { kind: "unmatched" };
      const { order, existingTransaction, reuseConflict } = found;

      if (reuseConflict || (existingTransaction && existingTransaction.orderId !== order.id)) {
        throw new PaymentProcessingError(
          409,
          "TXID_ALREADY_USED",
          "This transaction is already linked to a different order.",
        );
      }
      const finalized = FINALIZED_STATUSES.includes(order.status);
      // A live order can only be settled by one transaction. Once finalized,
      // other transactions to the same address are recorded uncredited for
      // audit instead of erroring (a watcher would retry them forever).
      if (!finalized && order.txid && order.txid !== txid) {
        throw new PaymentProcessingError(
          409,
          "ORDER_TXID_CONFLICT",
          "This order is already linked to a different transaction.",
        );
      }

      const expectedSats =
        ltcToSats(order.expectedLtcAmount.toFixed(8)) ?? 0n;
      const firstObservation = existingTransaction === null;
      let ledgerId = existingTransaction?.id ?? null;

      // Record the observation; the (provider, network, txid) unique key
      // prevents cross-order reuse on the same chain.
      if (!existingTransaction) {
        const created = await tx.paymentTransaction.create({
          data: {
            txid,
            provider: order.paymentProvider || "ltc",
            network: order.paymentNetwork || "LTC",
            orderId: order.id,
            address: input.toAddress,
            amountLtc: new Prisma.Decimal(input.amountLtc),
            confirmations: observedConfirmations,
            credited: false,
          },
        });
        ledgerId = created.id;
      } else if (observedConfirmations > existingTransaction.confirmations) {
        await tx.paymentTransaction.update({
          where: { id: existingTransaction.id },
          data: { confirmations: observedConfirmations },
        });
      }

      // Underpayment: never credit or advance the order.
      if (amountSats < expectedSats) {
        if (firstObservation) {
          await tx.fulfillmentLog.create({
            data: {
              orderId: order.id,
              action: "underpayment_seen",
              actor: "ltc_watcher",
              note: `Seen ${txid.slice(0, 16)}… for ${input.amountLtc} LTC; expected ${order.expectedLtcAmount.toFixed(8)} LTC. Not credited.`,
            },
          });
        }
        return {
          kind: "processed",
          orderId: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          confirmations: order.confirmations,
          requiredConfirmations: order.requiredConfirmations,
          duplicate: !firstObservation,
          credited: false,
          underpaid: true,
          becamePaid: false,
          message: "Payment is below the locked quote; order was not credited.",
        };
      }

      // Already-paid / fulfilled / refunded orders: only track confirmations
      // for the transaction that settled the order; anything else stays
      // uncredited in the ledger.
      if (finalized) {
        const settlingTx = order.txid === txid;
        const newConfirmations = settlingTx
          ? Math.max(order.confirmations, observedConfirmations)
          : order.confirmations;
        const confirmationsChanged = newConfirmations > order.confirmations;
        if (confirmationsChanged) {
          await tx.order.update({
            where: { id: order.id },
            data: { confirmations: newConfirmations },
          });
        }
        if (settlingTx && !existingTransaction?.credited && ledgerId) {
          await tx.paymentTransaction.update({
            where: { id: ledgerId },
            data: { credited: true, confirmations: newConfirmations },
          });
        }
        return {
          kind: "processed",
          orderId: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          confirmations: newConfirmations,
          requiredConfirmations: order.requiredConfirmations,
          duplicate: !confirmationsChanged,
          credited: false,
          underpaid: false,
          becamePaid: false,
          message: settlingTx
            ? "Payment already recorded for this order."
            : "Order is already finalized; transaction was not credited again.",
        };
      }

      // Credit flow: pending_payment | confirming | expired.
      const alreadyCredited = order.txid === txid;
      const newConfirmations = Math.max(
        order.confirmations,
        observedConfirmations,
      );
      const threshold = order.requiredConfirmations;
      const wasStatus = order.status;
      const thresholdReached = newConfirmations >= threshold;

      const updateData: Prisma.OrderUpdateInput = {
        confirmations: newConfirmations,
        status: thresholdReached ? "paid" : "confirming",
      };
      let creditedThisCall = false;
      if (!alreadyCredited) {
        updateData.txid = txid;
        updateData.receivedLtcAmount = new Prisma.Decimal(input.amountLtc);
        creditedThisCall = true;
      }

      const logs: Array<{ action: string; note: string }> = [];
      if (thresholdReached) {
        logs.push({
          action: "payment_confirmed",
          note: `Transaction ${txid.slice(0, 16)}… confirmed (${newConfirmations}/${threshold} confirmations).`,
        });
      } else if (firstObservation || wasStatus !== "confirming") {
        logs.push({
          action: "payment_detected",
          note: `Transaction ${txid.slice(0, 16)}… seen with ${newConfirmations}/${threshold} confirmations.`,
        });
      }
      if (wasStatus === "expired") {
        logs.push({
          action: "late_payment_accepted",
          note: "Payment arrived after the quote window; order re-opened and credited.",
        });
      }

      await tx.order.update({
        where: { id: order.id },
        data: updateData,
      });
      for (const log of logs) {
        await tx.fulfillmentLog.create({
          data: {
            orderId: order.id,
            action: log.action,
            actor: "ltc_watcher",
            note: log.note,
          },
        });
      }
      if (ledgerId) {
        await tx.paymentTransaction.update({
          where: { id: ledgerId },
          data: { credited: true, confirmations: newConfirmations },
        });
      }

      const stateChanged =
        creditedThisCall ||
        newConfirmations > order.confirmations ||
        (thresholdReached ? "paid" : "confirming") !== wasStatus;

      return {
        kind: "processed",
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: thresholdReached ? "paid" : "confirming",
        confirmations: newConfirmations,
        requiredConfirmations: threshold,
        duplicate: !stateChanged,
        credited: creditedThisCall,
        underpaid: false,
        becamePaid: thresholdReached,
        message: thresholdReached
          ? "Payment confirmed."
          : "Payment detected; awaiting confirmations.",
      };
    },
    { maxWait: 5_000, timeout: 10_000 },
    ),
  );

  if (outcome.kind === "unmatched") {
    return {
      matched: false,
      duplicate: false,
      credited: false,
      underpaid: false,
      orderId: null,
      orderNumber: null,
      status: null,
      confirmations: null,
      requiredConfirmations: null,
      message: "No order matches this deposit address.",
    };
  }

  let finalStatus: OrderStatus = outcome.status;
  if (outcome.becamePaid) {
    try {
      const queued = await queueFulfillment(outcome.orderId);
      if (queued.status === "pending_fulfillment" || queued.status === "delivered") {
        finalStatus = queued.status;
      }
    } catch (error) {
      console.error(
        `[ltc] fulfillment queueing failed for ${outcome.orderNumber}`,
        error,
      );
    }
  }

  let message = outcome.message;
  if (outcome.becamePaid) {
    if (finalStatus === "pending_fulfillment") {
      message = "Payment confirmed and queued for fulfillment.";
    } else if (finalStatus === "delivered") {
      message = "Payment confirmed and delivered.";
    } else if (finalStatus === "paid") {
      message = "Payment confirmed; fulfillment will be queued by the worker.";
    }
  }

  return {
    matched: true,
    duplicate: outcome.duplicate,
    credited: outcome.credited,
    underpaid: outcome.underpaid,
    orderId: outcome.orderId,
    orderNumber: outcome.orderNumber,
    status: finalStatus,
    confirmations: outcome.confirmations,
    requiredConfirmations: outcome.requiredConfirmations,
    message,
  };
}
