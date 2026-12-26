"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import type { PublicOrderDTO } from "@/lib/types";
import {
  STATUS_LABELS,
  TIMELINE_STEPS,
  timelineIndex,
  type OrderStatusValue,
} from "@/lib/order-status";
import {
  formatCountdown,
  formatDateTimeUtc,
  formatRate,
  formatUsd,
  looksLikeUrl,
  shortenMiddle,
} from "@/lib/format";
import {
  CopyAction,
  QrCode,
  RefreshIcon,
  StatusBadge,
} from "./CheckoutUi";

const POLL_MS = 4000;
const TERMINAL: readonly OrderStatusValue[] = ["delivered", "refunded"];

function assetName(asset = "LTC"): string {
  switch (asset.toUpperCase()) {
    case "BTC": return "Bitcoin";
    case "ETH": return "Ethereum";
    case "SOL": return "Solana";
    case "USDT": return "USDT";
    default: return "Litecoin";
  }
}

function headline(status: OrderStatusValue, asset = "LTC"): string {
  switch (status) {
    case "pending_payment":
      return `Send ${assetName(asset)} to lock in your collectible.`;
    case "confirming":
      return "Payment seen. Waiting on confirmations.";
    case "paid":
    case "pending_fulfillment":
      return "Payment confirmed. Preparing your delivery.";
    case "delivered":
      return "Delivered. It’s yours.";
    case "expired":
      return "This quote expired.";
    case "refunded":
      return "This order was refunded.";
  }
}

export function OrderTracker({ initialOrder }: { initialOrder: PublicOrderDTO }) {
  const [order, setOrder] = useState<PublicOrderDTO>(initialOrder);
  const [now, setNow] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [simulating, setSimulating] = useState<"detect" | "confirm" | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const orderRef = useRef(order);
  orderRef.current = order;

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/orders/${orderRef.current.id}`, {
        cache: "no-store",
      });
      if (!response.ok) return;
      const payload = (await response.json()) as { order?: PublicOrderDTO };
      if (payload.order) {
        setOrder(payload.order);
        setLastSyncedAt(Date.now());
      }
    } catch {
      // Offline or transient network error: keep showing the last known state.
    }
  }, []);

  // Local clock for the countdown; starts after mount to keep SSR deterministic.
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Live polling until the order reaches a terminal state.
  useEffect(() => {
    if (TERMINAL.includes(order.status)) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    function onVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [order.status, refresh]);

  async function handleManualRefresh() {
    setRefreshing(true);
    await refresh();
    window.setTimeout(() => setRefreshing(false), 350);
  }

  async function handleSimulate(mode: "detect" | "confirm") {
    if (simulating) return;
    setSimulating(mode);
    setSimError(null);
    try {
      const response = await fetch("/api/dev/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, mode }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setSimError(payload.error ?? "Sandbox simulation failed.");
      }
      await refresh();
    } catch {
      setSimError("Network error while simulating the payment.");
    } finally {
      setSimulating(null);
    }
  }

  const { status } = order;
  const stepIndex = timelineIndex(status);
  const stateBroken = status === "expired" || status === "refunded";
  const remainingMs =
    now === null ? null : new Date(order.expiresAt).getTime() - now;
  const secondsLeft =
    remainingMs === null ? null : Math.max(0, Math.floor(remainingMs / 1000));
  const urgent =
    secondsLeft !== null && secondsLeft <= 120 && status === "pending_payment";
  const confirmationPct =
    order.requiredConfirmations > 0
      ? Math.min(
          100,
          Math.round((order.confirmations / order.requiredConfirmations) * 100),
        )
      : 0;
  const asset = order.paymentAsset || "LTC";
  const network = order.paymentNetwork || "LTC";
  const paymentProvider = order.paymentProvider || order.paymentMode;
  const uriScheme =
    asset === "BTC" ? "bitcoin" : asset === "ETH" ? "ethereum" : asset === "SOL" ? "solana" : "litecoin";
  const paymentUri =
    asset === "USDT"
      ? order.ltcAddress
      : `${uriScheme}:${order.ltcAddress}?amount=${order.expectedLtcAmount}`;
  const sandboxAvailable =
    order.paymentMode === "sandbox" &&
    (status === "pending_payment" ||
      status === "confirming" ||
      status === "expired");
  const payloadIsUrl = order.deliveryPayload
    ? looksLikeUrl(order.deliveryPayload)
    : false;

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pb-24 pt-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/#top"
          className="rounded-lg text-[12.5px] font-medium text-muted transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple"
        >
          ← Back to collectibles
        </Link>
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-[11px] text-subtle">{order.orderNumber}</span>
          <StatusBadge status={status} />
        </div>
      </div>

      <header className="mt-7 max-w-[720px]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
          Order tracking · {order.item.categoryLabel} · {order.item.collection}
        </p>
        <h1 className="mt-2 text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-white sm:text-[38px]">
          {headline(status, asset)}
        </h1>
        <p className="mt-3 max-w-[600px] text-[13.5px] leading-relaxed text-muted">
          {order.item.name} ·{" "}
          <span className="font-mono text-[12px]">{order.item.skuId}</span>. Keep
          this page open — it refreshes itself as the network and fulfillment
          move.
        </p>
      </header>

      <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left column — timeline + order details */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <section
            aria-label="Order progress"
            className="rounded-2xl border border-white/[0.07] bg-surface p-5"
          >
            <ol className="flex flex-col gap-1">
              {TIMELINE_STEPS.map((step, index) => {
                const complete = !stateBroken && index < stepIndex;
                const active = !stateBroken && index === stepIndex;
                const reached = status === "delivered" && index <= stepIndex;
                const done = complete || reached;
                return (
                  <li
                    key={step.key}
                    aria-current={active ? "step" : undefined}
                    className="flex items-center gap-3.5 py-2"
                  >
                    <span
                      className={clsx(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold",
                        done && "bg-discord-green text-[#0c1a10]",
                        active && "bg-blurple text-white",
                        !done && !active && "bg-white/[0.06] text-muted",
                      )}
                    >
                      {done ? "✓" : index + 1}
                    </span>
                    <span
                      className={clsx(
                        "text-[14px] font-medium",
                        active || done ? "text-white" : "text-muted",
                      )}
                    >
                      {step.label}
                    </span>
                    {active && status !== "delivered" ? (
                      <span
                        aria-hidden="true"
                        className="ml-auto h-2 w-2 rounded-full bg-blurple animate-pulse"
                      />
                    ) : null}
                    {index === 3 && status === "delivered" && order.deliveredAt ? (
                      <span className="ml-auto hidden font-mono text-[11px] text-subtle sm:inline">
                        {formatDateTimeUtc(order.deliveredAt)}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {stateBroken ? (
              <p
                className={clsx(
                  "mt-4 rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed",
                  status === "expired"
                    ? "border-discord-yellow/30 bg-discord-yellow/[0.07] text-[#f0d391]"
                    : "border-white/[0.08] bg-white/[0.03] text-muted",
                )}
              >
                {status === "expired"
                  ? "The 15-minute quote window closed before a payment was confirmed. Don’t send to this address unless you already sent before expiry — late payments are still credited automatically, and this page keeps checking."
                  : "An operator marked this order refunded. If you believe this is a mistake, reply to your receipt email with the order number."}
              </p>
            ) : null}
          </section>

          <section
            aria-label="Order details"
            className="rounded-2xl border border-white/[0.07] bg-surface p-5"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-[#14101d]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={order.item.assetUrl}
                  alt=""
                  className="h-full w-full object-contain p-1"
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[14.5px] font-semibold text-white">
                  {order.item.name}
                </p>
                <p className="mt-0.5 text-[12px] text-muted">
                  {order.item.categoryLabel} · {order.item.collection}
                </p>
              </div>
            </div>

            <dl className="mt-4 flex flex-col">
              {[
                ["SKU ID", order.item.skuId, true],
                ["Receipt email", order.buyerEmailMasked, true],
                [
                  "Quote",
                  `${formatUsd(order.quoteUsdCents)} @ ${formatRate(order.ltcUsdRate)} USD/${asset} ? ${asset}/${network} via ${paymentProvider}`,
                  true,
                ],
                ["Opened", formatDateTimeUtc(order.createdAt), true],
                [
                  "Quote window",
                  status === "pending_payment"
                    ? secondsLeft === null
                      ? "expires in —:—"
                      : `expires in ${formatCountdown(secondsLeft * 1000)}`
                    : formatDateTimeUtc(order.expiresAt),
                  true,
                ],
                ["Received", `${order.receivedLtcAmount} ${asset}`, true],
                [
                  "Confirmations",
                  `${order.confirmations} / ${order.requiredConfirmations}`,
                  true,
                ],
              ].map(([label, value, mono]) => (
                <div
                  key={String(label)}
                  className="flex items-baseline justify-between gap-5 border-b border-white/[0.05] py-2.5 text-[12.5px] last:border-b-0"
                >
                  <dt className="shrink-0 text-muted">{label}</dt>
                  <dd
                    className={clsx(
                      "break-all text-right text-[#dbdee1]",
                      mono && "font-mono text-[11.5px]",
                    )}
                  >
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        {/* Right column — payment / delivery card */}
        <div className="lg:col-span-5">
          <div className="flex flex-col gap-4 lg:sticky lg:top-20">
            {(status === "pending_payment" || status === "confirming") && (
              <section
                aria-label={`${asset} payment`}
                className="rounded-2xl border border-white/[0.07] bg-surface p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">
                    {status === "pending_payment"
                      ? `Pay with ${asset} (${network})`
                      : `Confirming ${asset} on-chain`}
                  </h2>
                  {status === "pending_payment" ? (
                    <span
                      className={clsx(
                        "rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums",
                        urgent
                          ? "border-discord-yellow/40 bg-discord-yellow/10 text-discord-yellow"
                          : "border-white/[0.08] bg-white/[0.03] text-[#dbdee1]",
                      )}
                    >
                      Expires in{" "}
                      <span data-testid="countdown">
                        {secondsLeft === null ? "—:—" : formatCountdown(secondsLeft * 1000)}
                      </span>
                    </span>
                  ) : (
                    <span className="rounded-full border border-blurple/40 bg-blurple/10 px-2.5 py-1 text-[11px] font-semibold text-[#ddd0ff]">
                      Awaiting blocks
                    </span>
                  )}
                </div>

                <div className="mt-5 flex flex-col items-center gap-2.5">
                  <QrCode
                    value={paymentUri}
                    size={176}
                    label={`QR code for ${order.ltcAddress}`}
                  />
                  <p className="text-[11px] text-subtle">
                    Scan with any {asset} wallet — address + exact amount
                  </p>
                </div>

                <div className="mt-5 rounded-xl border border-white/[0.07] bg-[#14101d] px-4 py-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
                    Exact amount
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-3">
                    <span
                      data-testid="expected-amount"
                      className="font-mono text-[22px] font-bold leading-none tabular-nums text-white sm:text-[24px]"
                    >
                      {order.expectedLtcAmount}{" "}
                      <span className="text-[14px] font-semibold text-muted">{asset}</span>
                    </span>
                    <CopyAction
                      text={order.expectedLtcAmount}
                      label="Copy"
                      ariaLabel={`Copy exact ${asset} amount`}
                    />
                  </div>
                  <p className="mt-2 text-[12px] text-muted">
                    ≈ {formatUsd(order.quoteUsdCents)} locked at{" "}
                    {formatRate(order.ltcUsdRate)} USD/{asset}
                  </p>
                </div>

                <div className="mt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
                    {order.paymentMode === "live"
                      ? `${asset} deposit address`
                      : `One-time ${asset} address`}
                  </p>
                  <p
                    data-testid="ltc-address"
                    className="mt-1.5 break-all font-mono text-[12.5px] leading-relaxed text-[#dbdee1]"
                  >
                    {order.ltcAddress}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <CopyAction
                      text={order.ltcAddress}
                      label="Copy address"
                      ariaLabel={`Copy ${asset} address`}
                    />
                    <CopyAction
                      text={order.expectedLtcAmount}
                      label="Copy amount"
                      ariaLabel={`Copy exact ${asset} amount`}
                    />
                  </div>
                </div>

                {status === "confirming" ? (
                  <div className="mt-5 rounded-xl border border-blurple/30 bg-blurple/[0.07] p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-[12px] font-semibold text-[#ddd0ff]">
                        Confirmations
                      </p>
                      <p
                        className="font-mono text-[12px] font-semibold text-white"
                        data-testid="confirmations"
                      >
                        {order.confirmations} / {order.requiredConfirmations}
                      </p>
                    </div>
                    <div
                      className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={order.requiredConfirmations}
                      aria-valuenow={order.confirmations}
                      aria-label="Payment confirmations"
                    >
                      <div
                        className="h-full rounded-full bg-blurple transition-all duration-500"
                        style={{ width: `${confirmationPct}%` }}
                      />
                    </div>
                    {order.txid ? (
                      <p className="mt-3 break-all font-mono text-[10.5px] leading-relaxed text-muted">
                        txid {shortenMiddle(order.txid, 16, 10)}
                      </p>
                    ) : null}
                    <p className="mt-2 text-[12px] leading-relaxed text-muted">
                      Transaction detected and credited to this order. Delivery
                      unlocks once {order.requiredConfirmations} confirmations
                      land on the {asset} network.
                    </p>
                  </div>
                ) : (
                  <p className="mt-4 text-[12px] leading-relaxed text-muted">
                    Send the exact amount in a single transaction before the
                    timer ends. Underpayments aren’t credited. This page updates
                    by itself — no need to refresh.
                  </p>
                )}
              </section>
            )}

            {(status === "paid" || status === "pending_fulfillment") && (
              <section
                aria-label="Fulfillment in progress"
                className="rounded-2xl border border-blurple/35 bg-gradient-to-b from-blurple/[0.14] to-surface p-5"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#ddd0ff]">
                  Payment confirmed
                </p>
                <p className="mt-2 text-[28px] font-bold leading-none tabular-nums text-white">
                  {order.receivedLtcAmount}{" "}
                  <span className="text-[16px] font-semibold text-muted">{asset} received</span>
                </p>
                <div className="mt-4 flex flex-col gap-1.5 border-t border-white/[0.08] pt-3.5 font-mono text-[11px] text-muted">
                  <p>
                    Confirmations {order.confirmations} / {order.requiredConfirmations}
                  </p>
                  {order.txid ? (
                    <p className="break-all">txid {shortenMiddle(order.txid, 18, 12)}</p>
                  ) : null}
                </div>
                <div className="mt-4 flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blurple animate-pulse"
                  />
                  <p className="text-[13px] leading-relaxed text-[#dbdee1]">
                    Your order is in the fulfillment queue. A receipt has been
                    sent to {order.buyerEmailMasked}. The gift link appears here
                    automatically the moment delivery is ready — this page
                    checks every few seconds.
                  </p>
                </div>
              </section>
            )}

            {status === "delivered" && (
              <section
                aria-label="Delivery"
                className="rounded-2xl border border-discord-green/40 bg-discord-green/[0.06] p-5"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#57F287]">
                  Delivery · released
                </p>
                <h2 className="mt-2 text-[24px] font-bold leading-tight tracking-[-0.01em] text-white">
                  Your reward is ready.
                </h2>
                {order.deliveredAt ? (
                  <p className="mt-1 font-mono text-[11px] text-subtle">
                    Delivered {formatDateTimeUtc(order.deliveredAt)}
                  </p>
                ) : null}

                {order.deliveryPayload ? (
                  <div className="mt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
                      {payloadIsUrl ? "Delivery link" : "Delivery code / payload"}
                    </p>
                    <div
                      data-testid="delivery-payload"
                      className="mt-1.5 select-all break-all rounded-xl border border-white/[0.08] bg-[#0b0812] px-3.5 py-3 font-mono text-[13px] leading-relaxed text-white"
                    >
                      {order.deliveryPayload}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <CopyAction
                        text={order.deliveryPayload}
                        label={payloadIsUrl ? "Copy link" : "Copy payload"}
                        className="!h-10 !px-4 !text-[13px] !font-semibold"
                      />
                      {payloadIsUrl ? (
                        <a
                          href={order.deliveryPayload}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-blurple px-4 text-[13px] font-semibold text-white transition hover:bg-blurple-hover"
                        >
                          Open delivery
                          <ArrowRightGlyph />
                        </a>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-[13px] leading-relaxed text-[#dbdee1]">
                    This order was delivered as a ticket release. Your email
                    receipt for {order.orderNumber} is the record support needs.
                  </p>
                )}
                <p className="mt-4 border-t border-white/[0.08] pt-3.5 text-[12px] leading-relaxed text-muted">
                  A copy went to {order.buyerEmailMasked}. Keep this page
                  bookmarked — anyone with this link can view the delivery.
                </p>
              </section>
            )}

            {status === "expired" && (
              <section
                aria-label="Quote expired"
                className="rounded-2xl border border-discord-yellow/30 bg-surface p-5"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-discord-yellow">
                  Quote expired
                </p>
                <h2 className="mt-2 text-[24px] font-bold leading-tight text-white">
                  This window has closed.
                </h2>
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  The locked rate for {order.orderNumber} was valid until{" "}
                  {formatDateTimeUtc(order.expiresAt)}. No confirmed payment
                  arrived before then. If you already broadcast a transaction, it
                  will still be credited automatically — keep this page open.
                </p>
                <Link
                  href="/#top"
                  className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-blurple px-4 text-[13px] font-semibold text-white transition hover:bg-blurple-hover"
                >
                  Start a fresh quote
                  <ArrowRightGlyph />
                </Link>
              </section>
            )}

            {status === "refunded" && (
              <section
                aria-label="Refunded"
                className="rounded-2xl border border-white/[0.08] bg-surface p-5"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                  Refunded
                </p>
                <h2 className="mt-2 text-[24px] font-bold leading-tight text-white">
                  Order closed.
                </h2>
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  {STATUS_LABELS.refunded}. An operator has closed this order. If
                  you sent {asset}, the refund is handled out-of-band to the
                  originating wallet; keep your receipt email for reference.
                </p>
              </section>
            )}

            {/* Sync indicator + manual refresh */}
            <div className="flex items-center justify-between gap-3 px-1">
              <p className="text-[11.5px] text-subtle">
                {TERMINAL.includes(status) ? (
                  "Final state"
                ) : (
                  <>
                    <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-blurple align-middle animate-pulse" />
                    {lastSyncedAt === null
                      ? `Auto-refresh every ${POLL_MS / 1000}s`
                      : `Synced ${new Date(lastSyncedAt).toLocaleTimeString("en-US", { hour12: false })}`}
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple"
              >
                <RefreshIcon className={clsx("h-3.5 w-3.5", refreshing && "animate-spin")} />
                Refresh
              </button>
            </div>

            {sandboxAvailable ? (
              <section
                aria-label="Sandbox tools"
                className="rounded-2xl border border-dashed border-white/[0.14] p-4"
              >
                <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                  Sandbox tools · mock payments
                </p>
                <p className="mt-1.5 text-[12px] leading-relaxed text-subtle">
                  Local testing only. These buttons push a deterministic test
                  transaction through the same webhook processor real payments
                  use.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={simulating !== null}
                    onClick={() => void handleSimulate("detect")}
                    className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 text-[12px] font-semibold text-ink transition hover:border-white/[0.2] hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {simulating === "detect"
                      ? "Simulating…"
                      : `Detect tx (${Math.max(0, order.requiredConfirmations - 1)}/${order.requiredConfirmations} conf)`}
                  </button>
                  <button
                    type="button"
                    disabled={simulating !== null}
                    onClick={() => void handleSimulate("confirm")}
                    className="inline-flex h-9 flex-1 items-center justify-center rounded-lg bg-blurple px-3 text-[12px] font-semibold text-white transition hover:bg-blurple-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {simulating === "confirm"
                      ? "Simulating…"
                      : `Confirm tx (${order.requiredConfirmations}/${order.requiredConfirmations} conf)`}
                  </button>
                </div>
                {simError ? (
                  <p role="alert" className="mt-2.5 text-[12px] text-discord-red">
                    {simError}
                  </p>
                ) : null}
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function ArrowRightGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}
