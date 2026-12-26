import { satsToLtc } from "../ltc";
import { getEnv } from "../env";
import { validateLitecoinAddress } from "../ltc-address";
import { prisma } from "../prisma";
import { getRuntimeSettings } from "../settings";
import { EsploraClient, type EsploraTx } from "./esplora";
import { PaymentProcessingError, processLtcWebhook } from "./processor";

export interface LiveWatcherResult {
  /** False when live mode is off, the wallet is invalid, or nothing ran. */
  ran: boolean;
  reason: string | null;
  address: string | null;
  tipHeight: number | null;
  /** Transactions returned for the address by the explorer. */
  scanned: number;
  /** Transactions that actually paid the shop wallet. */
  receipts: number;
  /** Receipts matched to an order (new or duplicate observations). */
  matched: number;
  /** Receipts that credited an order for the first time. */
  credited: number;
  /** Receipts that paid the wallet but matched no order (e.g. wrong amount). */
  unmatched: number;
  /** Confirmation follow-ups on confirming orders not in the recent tx list. */
  confirmationsChecked: number;
  errors: number;
}

export interface RunLiveWatcherOptions {
  /** Test seam: custom fetch for the Esplora API. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const TXID_RE = /^[a-f0-9]{64}$/;

function emptyResult(
  ran: boolean,
  reason: string | null,
  address: string | null = null,
): LiveWatcherResult {
  return {
    ran,
    reason,
    address,
    tipHeight: null,
    scanned: 0,
    receipts: 0,
    matched: 0,
    credited: 0,
    unmatched: 0,
    confirmationsChecked: 0,
    errors: 0,
  };
}

function sumOutputsToAddress(tx: EsploraTx, address: string): bigint {
  if (!Array.isArray(tx.vout)) return 0n;
  let total = 0n;
  for (const output of tx.vout) {
    if (!output || typeof output !== "object") continue;
    if (typeof output.scriptpubkey_address !== "string") continue;
    if (output.scriptpubkey_address.toLowerCase() !== address) continue;
    if (
      typeof output.value !== "number" ||
      !Number.isSafeInteger(output.value) ||
      output.value <= 0
    ) {
      continue;
    }
    total += BigInt(output.value);
  }
  return total;
}

function confirmationsFor(tx: EsploraTx, tipHeight: number): number {
  const status = tx.status;
  if (!status || status.confirmed !== true) return 0;
  const height = status.block_height;
  if (typeof height !== "number" || !Number.isSafeInteger(height) || height <= 0) {
    return 0;
  }
  if (height > tipHeight) return 0;
  return tipHeight - height + 1;
}

function logWatcherError(context: string, error: unknown): void {
  if (error instanceof PaymentProcessingError) {
    console.warn(
      `[live-watcher] ${context}: ${error.code} (${error.status}) ${error.message}`,
    );
    return;
  }
  console.error(
    `[live-watcher] ${context} failed:`,
    error instanceof Error ? error.message : error,
  );
}

/**
 * One live-wallet watcher pass:
 *
 * 1. Polls the configured Esplora API for the latest transactions sent to the
 *    operator's LTC wallet (mempool + recent confirmed).
 * 2. Feeds every output that pays the wallet into `processLtcWebhook`, which
 *    matches the exact amount to an order and advances its confirmations.
 * 3. Follows up any `confirming` order whose txid fell out of the explorer's
 *    recent list via `GET /tx/:txid`, so confirmations still reach the payout
 *    threshold and trigger fulfillment.
 *
 * Idempotent: the processor's unique txid ledger and monotonic confirmation
 * updates make repeated passes (worker + order polling + webhook) safe.
 */
export async function runLiveWatcher(
  options: RunLiveWatcherOptions = {},
): Promise<LiveWatcherResult> {
  const settings = await getRuntimeSettings();
  if (settings.paymentMode !== "live") {
    return emptyResult(false, "sandbox_mode");
  }
  const activeProvider = getEnv().PAYMENT_PROVIDER;
  if (activeProvider === "shkeeper" || activeProvider === "nowpayments") {
    return emptyResult(false, "external_gateway");
  }
  const wallet = validateLitecoinAddress(settings.ltcWalletAddress);
  if (!wallet.valid) {
    return emptyResult(false, "invalid_wallet");
  }
  const address = wallet.normalized;
  const client = new EsploraClient(settings.ltcEsploraUrl, {
    timeoutMs: options.timeoutMs ?? 8_000,
    fetchImpl: options.fetchImpl,
  });

  const tipHeight = await client.getTipHeight();
  const txs = await client.getAddressTxs(address);

  const result = emptyResult(true, null, address);
  result.tipHeight = tipHeight;
  result.scanned = txs.length;

  const seenTxids = new Set<string>();

  for (const tx of txs) {
    if (!tx || typeof tx !== "object" || typeof tx.txid !== "string") continue;
    const txid = tx.txid.toLowerCase();
    if (!TXID_RE.test(txid) || seenTxids.has(txid)) continue;
    seenTxids.add(txid);

    const received = sumOutputsToAddress(tx, address);
    if (received <= 0n) continue;
    result.receipts += 1;

    try {
      const outcome = await processLtcWebhook({
        txid,
        toAddress: address,
        amountLtc: satsToLtc(received),
        confirmations: confirmationsFor(tx, tipHeight),
      });
      if (outcome.matched) result.matched += 1;
      else result.unmatched += 1;
      if (outcome.credited) result.credited += 1;
    } catch (error) {
      result.errors += 1;
      logWatcherError(`processing tx ${txid.slice(0, 16)}…`, error);
    }
  }

  // Track confirmations for orders still confirming whose tx no longer appears
  // in the recent address history (or was only partially observed there).
  const confirming = await prisma.order.findMany({
    where: {
      paymentMode: "live",
      ltcAddress: address,
      status: "confirming",
      txid: { not: null },
    },
    select: { id: true, txid: true, receivedLtcAmount: true },
  });

  for (const order of confirming) {
    const txid = order.txid?.toLowerCase();
    if (!txid || !TXID_RE.test(txid) || seenTxids.has(txid)) continue;
    seenTxids.add(txid);
    const amount = order.receivedLtcAmount.toFixed(8);
    if (Number(amount) <= 0) continue;
    try {
      const tx = await client.getTx(txid);
      const outcome = await processLtcWebhook({
        txid,
        toAddress: address,
        amountLtc: amount,
        confirmations: confirmationsFor(tx, tipHeight),
      });
      result.confirmationsChecked += 1;
      if (outcome.matched) result.matched += 1;
    } catch (error) {
      result.errors += 1;
      logWatcherError(`confirming order ${order.id}`, error);
    }
  }

  return result;
}

const WATCH_THROTTLE_MS = 7_000;
let lastWatchStartedAt = 0;
let inFlight: Promise<void> | null = null;

/**
 * Fire-and-forget watcher pass for public order polling: runs at most once
 * every 7 seconds per server process and never throws. Combined with the
 * embedded worker this makes live payments progress even if only the web
 * server is running (e.g. serverless or worker disabled).
 */
export async function maybeRunLiveWatcher(): Promise<void> {
  if (inFlight) return inFlight;
  const now = Date.now();
  if (now - lastWatchStartedAt < WATCH_THROTTLE_MS) return;
  lastWatchStartedAt = now;
  inFlight = runLiveWatcher({ timeoutMs: 6_000 })
    .then((result) => {
      if (result.errors > 0) {
        console.warn(
          `[live-watcher] pass finished with ${result.errors} error(s) (${result.reason ?? "ok"}).`,
        );
      }
    })
    .catch((error: unknown) => {
      console.warn(
        "[live-watcher] background check skipped:",
        error instanceof Error ? error.message : error,
      );
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
