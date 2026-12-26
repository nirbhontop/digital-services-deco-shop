import { Prisma, type OrderStatus, type PaymentTransaction } from "@prisma/client";
import { queueFulfillment } from "../fulfillment/queue";
import { ltcToSats } from "../ltc";
import { prisma } from "../prisma";
import { withRetry } from "../tx";
import { normalizeCryptoAmount, type PaymentAsset, type PaymentNetwork } from "./assets";
import { PaymentProcessingError } from "./processor";

export type ExternalProvider = "shkeeper" | "nowpayments";

export interface ProviderPaymentInput {
  provider: ExternalProvider;
  asset: PaymentAsset;
  network: PaymentNetwork;
  /** Provider external order id (Decor Vault orderNumber / order id). */
  orderReference: string;
  /** Optional provider payment id stored on the order (NOWPayments payment_id). */
  providerPaymentId?: string;
  txid: string;
  /** Amount of this transaction in crypto (8 decimal string). */
  amountCrypto: string;
  /** Total invoice amount applied against the order quote (defaults to amountCrypto). */
  appliedAmountCrypto?: string;
  confirmations: number;
  /** True when the provider reports the invoice fully paid/confirmed. */
  paid: boolean;
  /**
   * False for extra ledger transactions that should be recorded uncredited
   * (e.g. additional SHKeeper callback transactions beyond the trigger one).
   */
  ledgerCredit?: boolean;
}

export interface ProviderPaymentResult {
  matched: boolean;
  duplicate: boolean;
  credited: boolean;
  underpaid: boolean;
  orderId: string | null;
  orderNumber: string | null;
  status: OrderStatus | null;
  confirmations: number | null;
  requiredConfirmations: number | null;
  provider: ExternalProvider;
  asset: PaymentAsset;
  network: PaymentNetwork;
  txid: string;
  message: string;
}

const FINALIZED_STATUSES: readonly OrderStatus[] = [
  "paid",
  "pending_fulfillment",
  "delivered",
  "refunded",
];

type ProviderOutcome =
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

async function findOrder(
  tx: Prisma.TransactionClient,
  input: ProviderPaymentInput,
) {
  const ref = input.orderReference.trim();
  const or: Prisma.OrderWhereInput[] = [
    { id: ref },
    { orderNumber: ref },
    { orderNumber: ref.toUpperCase() },
  ];
  if (input.providerPaymentId) {
    or.push({ providerPaymentId: input.providerPaymentId });
  }
  return tx.order.findFirst({
    where: {
      OR: or,
      paymentProvider: input.provider,
    },
  });
}

/**
 * Applies one external-gateway payment event (SHKeeper / NOWPayments) to the
 * order identified by external order reference. Ledger rows are keyed by the
 * composite unique (provider, network, txid), so duplicate callbacks never
 * double-credit, while the same txid on another chain stays independent.
 */
export async function processProviderPayment(
  input: ProviderPaymentInput,
): Promise<ProviderPaymentResult> {
  const provider = input.provider;
  const asset = input.asset;
  const network = input.network;
  const txid = input.txid.trim().toLowerCase();
  if (!txid || txid.length > 200) {
    throw new PaymentProcessingError(400, "INVALID_TXID", "txid is required.");
  }
  const amountCrypto = normalizeCryptoAmount(input.amountCrypto, 8);
  const appliedRaw = input.appliedAmountCrypto ?? input.amountCrypto;
  const appliedCrypto = normalizeCryptoAmount(appliedRaw, 8);
  if (!amountCrypto || !appliedCrypto) {
    throw new PaymentProcessingError(
      400,
      "INVALID_AMOUNT",
      "Payment amount must be a valid decimal string.",
    );
  }
  const amountSats = ltcToSats(amountCrypto);
  const appliedSats = ltcToSats(appliedCrypto);
  if (amountSats === null || amountSats <= 0n || appliedSats === null || appliedSats <= 0n) {
    throw new PaymentProcessingError(
      400,
      "INVALID_AMOUNT",
      "Payment amount must be greater than zero.",
    );
  }
  const observedConfirmations = Math.max(0, Math.floor(input.confirmations || 0));
  const ledgerCredit = input.ledgerCredit !== false;

  const outcome: ProviderOutcome = await withRetry(() =>
    prisma.$transaction(
      async (tx): Promise<ProviderOutcome> => {
        const order = await findOrder(tx, input);
        if (!order) return { kind: "unmatched" };

        if (
          order.paymentAsset.toUpperCase() !== asset ||
          order.paymentNetwork.toUpperCase() !== network
        ) {
          throw new PaymentProcessingError(
            409,
            "ORDER_PAYMENT_MISMATCH",
            `Order ${order.orderNumber} expects ${order.paymentAsset}/${order.paymentNetwork}, not ${asset}/${network}.`,
          );
        }

        const existingTransaction: PaymentTransaction | null =
          await tx.paymentTransaction.findUnique({
            where: {
              provider_network_txid: { provider, network, txid },
            },
          });
        if (existingTransaction && existingTransaction.orderId !== order.id) {
          throw new PaymentProcessingError(
            409,
            "TXID_ALREADY_USED",
            "This transaction is already linked to a different order.",
          );
        }

        const firstObservation = existingTransaction === null;
        let ledgerId = existingTransaction?.id ?? null;
        if (!existingTransaction) {
          const created = await tx.paymentTransaction.create({
            data: {
              txid,
              provider,
              network,
              orderId: order.id,
              address: order.ltcAddress,
              amountLtc: new Prisma.Decimal(amountCrypto),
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

        // Extra ledger transactions (split invoice callbacks) are audit-only.
        if (!ledgerCredit) {
          if (firstObservation) {
            await tx.fulfillmentLog.create({
              data: {
                orderId: order.id,
                action: `${provider}_transaction_seen`,
                actor: `payment:${provider}`,
                note: `Recorded extra transaction ${txid.slice(0, 16)}… for ${amountCrypto} ${asset}; not credited separately.`,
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
            underpaid: false,
            becamePaid: false,
            message: "Transaction recorded for audit.",
          };
        }

        const expectedSats =
          ltcToSats(order.expectedLtcAmount.toFixed(8)) ?? 0n;

        if (appliedSats < expectedSats) {
          if (firstObservation) {
            await tx.fulfillmentLog.create({
              data: {
                orderId: order.id,
                action: "underpayment_seen",
                actor: `payment:${provider}`,
                note: `Seen ${appliedCrypto} ${asset} (${network}) tx ${txid.slice(0, 16)}…; expected ${order.expectedLtcAmount.toFixed(8)} ${order.paymentAsset}. Not credited.`,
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

        const finalized = FINALIZED_STATUSES.includes(order.status);
        if (finalized) {
          const settlingTx = order.txid === txid;
          const newConfirmations = settlingTx
            ? Math.max(order.confirmations, input.paid ? order.requiredConfirmations : observedConfirmations)
            : order.confirmations;
          if (settlingTx && newConfirmations > order.confirmations) {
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
            duplicate: true,
            credited: false,
            underpaid: false,
            becamePaid: false,
            message: settlingTx
              ? "Payment already recorded for this order."
              : "Order is already finalized; transaction was not credited again.",
          };
        }

        if (!order.txid && order.status !== "pending_payment" && order.status !== "expired") {
          // Defensive: only pending/confirming/expired orders reach here.
        }
        if (order.txid && order.txid !== txid) {
          throw new PaymentProcessingError(
            409,
            "ORDER_TXID_CONFLICT",
            "This order is already linked to a different transaction.",
          );
        }

        const threshold = order.requiredConfirmations;
        const effectiveConfirmations = input.paid
          ? Math.max(threshold, observedConfirmations)
          : Math.max(observedConfirmations, 0);
        const thresholdReached = input.paid || effectiveConfirmations >= threshold;
        const wasStatus = order.status;
        const newConfirmations = Math.max(order.confirmations, effectiveConfirmations);
        const alreadyCredited = order.txid === txid;

        const updateData: Prisma.OrderUpdateInput = {
          confirmations: newConfirmations,
          status: thresholdReached ? "paid" : "confirming",
          providerPaymentId: input.providerPaymentId ?? order.providerPaymentId,
        };
        let creditedThisCall = false;
        if (!alreadyCredited) {
          updateData.txid = txid;
          updateData.receivedLtcAmount = new Prisma.Decimal(appliedCrypto);
          creditedThisCall = true;
        }

        const logs: Array<{ action: string; note: string }> = [];
        if (thresholdReached) {
          logs.push({
            action: "payment_confirmed",
            note: `Transaction ${txid.slice(0, 16)}… confirmed via ${provider} (${asset}/${network}); ${appliedCrypto} ${asset}.`,
          });
        } else {
          logs.push({
            action: "payment_detected",
            note: `Transaction ${txid.slice(0, 16)}… seen via ${provider} (${asset}/${network}) with ${newConfirmations}/${threshold} confirmations.`,
          });
        }
        if (wasStatus === "expired") {
          logs.push({
            action: "late_payment_accepted",
            note: "Payment arrived after the quote window; order re-opened and credited.",
          });
        }

        await tx.order.update({ where: { id: order.id }, data: updateData });
        for (const log of logs) {
          await tx.fulfillmentLog.create({
            data: {
              orderId: order.id,
              action: log.action,
              actor: `payment:${provider}`,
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

        const becamePaid = thresholdReached && !finalized;
        return {
          kind: "processed",
          orderId: order.id,
          orderNumber: order.orderNumber,
          status: thresholdReached ? "paid" : "confirming",
          confirmations: newConfirmations,
          requiredConfirmations: threshold,
          duplicate: !creditedThisCall && !thresholdReached && newConfirmations === order.confirmations,
          credited: creditedThisCall,
          underpaid: false,
          becamePaid,
          message: thresholdReached ? "Payment confirmed." : "Payment detected; awaiting confirmations.",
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
      provider,
      asset,
      network,
      txid,
      message: "No order matches this external order reference.",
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
        `[payment:${provider}] fulfillment queueing failed for ${outcome.orderNumber}`,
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
    provider,
    asset,
    network,
    txid,
    message,
  };
}
