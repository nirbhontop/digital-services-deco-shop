"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import {
  ORDER_STATUSES,
  STATUS_LABELS,
  type OrderStatusValue,
} from "@/lib/order-status";
import { formatDateTimeUtc, formatRate, formatUsd } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import type {
  AdminOrderDetail,
  AdminOrderSummary,
  StatusCounts,
} from "@/lib/types";
import {
  ArrowRightIcon,
  CopyAction,
  LogoutIcon,
  RefreshIcon,
  StatusBadge,
} from "./CheckoutUi";
import { CheckIcon, CloseIcon } from "../icons";

type StatusFilter = "all" | OrderStatusValue;

const FILTERS: StatusFilter[] = ["all", ...ORDER_STATUSES];
const POLL_MS = 8000;
const REFUNDABLE: readonly OrderStatusValue[] = [
  "confirming",
  "paid",
  "pending_fulfillment",
  "delivered",
];

const INPUT_CLASS =
  "w-full rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[13px] text-white outline-none transition placeholder:text-subtle focus:border-blurple/70 focus:ring-2 focus:ring-blurple/20";
const PRIMARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-blurple font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55";
const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] font-semibold text-ink transition hover:border-white/[0.16] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-55";

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // Non-JSON response body.
  }
  return fallback;
}

function FieldRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.05] py-2.5 text-[12.5px] last:border-b-0">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-all text-right font-mono text-[11.5px] text-[#dbdee1]">
        {children}
      </dd>
    </div>
  );
}

function PurchaseAttemptsPanel({
  detail,
  adapter,
  onUpdated,
  onUnauthorized,
}: {
  detail: AdminOrderDetail;
  adapter: string;
  onUpdated: (order: AdminOrderDetail) => void;
  onUnauthorized: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const [ackUnknown, setAckUnknown] = useState(false);

  useEffect(() => {
    setBusy(false);
    setError(null);
    setRetryNote(null);
    setAckUnknown(false);
  }, [detail.id]);

  const attempts = detail.purchaseAttempts ?? [];
  const latest = attempts[0];
  const automated = adapter === "discord_gift";
  const canRetry = automated && detail.status === "pending_fulfillment";
  const needsAck =
    latest?.status === "unknown" ||
    (latest?.status === "pending" &&
      Date.now() - new Date(latest.createdAt).getTime() > 2 * 60 * 1000);

  async function handleRetry() {
    if (busy || !canRetry) return;
    if (needsAck && !ackUnknown) {
      setError(
        "Confirm you checked the purchasing Discord account before retrying an unknown attempt.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    setRetryNote(null);
    try {
      const response = await fetch(`/api/admin/orders/${detail.id}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowUnknownOutcome: needsAck && ackUnknown }),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setError(await readError(response, "Could not retry the Discord purchase."));
        return;
      }
      const result = (await response.json()) as {
        order: AdminOrderDetail;
        outcome?: { status: string | null };
      };
      setRetryNote(
        result.order.status === "delivered"
          ? "Discord purchase succeeded — the gift link is delivered to the buyer."
          : "Discord purchase did not complete. Check the latest attempt below.",
      );
      onUpdated(result.order);
    } catch {
      setError("Network error while retrying the Discord purchase.");
    } finally {
      setBusy(false);
    }
  }

  if (!automated && attempts.length === 0) return null;

  return (
    <div className="mt-5 border-t border-white/[0.07] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
          Discord gift purchase
        </h3>
        <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10.5px] text-subtle">
          {automated ? "auto-purchase on" : "auto-purchase off"}
        </span>
      </div>

      {attempts.length === 0 ? (
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          {automated
            ? "No automated purchase attempt yet. It runs automatically when payment reaches the required confirmations."
            : "Configured adapter is the manual queue. Retry becomes available when FULFILLMENT_ADAPTER=discord_gift."}
        </p>
      ) : (
        <ol className="mt-3 flex flex-col gap-2">
          {attempts.map((attempt) => {
            const statusClass =
              attempt.status === "succeeded"
                ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                : attempt.status === "pending"
                  ? "border-blurple/45 bg-blurple/10 text-[#c9cdfb]"
                  : attempt.status === "unknown"
                    ? "border-discord-yellow/40 bg-discord-yellow/10 text-discord-yellow"
                    : "border-discord-red/40 bg-discord-red/10 text-[#fda4a6]";
            return (
              <li
                key={attempt.id}
                className="rounded-xl border border-white/[0.07] bg-[#14101d] px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={clsx(
                      "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]",
                      statusClass,
                    )}
                  >
                    {attempt.status}
                  </span>
                  <span className="font-mono text-[10.5px] text-subtle">
                    {formatDateTimeUtc(attempt.createdAt)}
                  </span>
                </div>
                <div className="mt-2 flex flex-col gap-1 font-mono text-[11px] leading-relaxed text-muted">
                  <p className="break-all">SKU {attempt.skuId}</p>
                  <p className="break-all">load {attempt.loadId}</p>
                  {attempt.httpStatus !== null ? (
                    <p>HTTP {attempt.httpStatus}</p>
                  ) : null}
                  {attempt.errorCode !== null ? (
                    <p>Discord error {attempt.errorCode}</p>
                  ) : null}
                  {attempt.paymentId ? (
                    <p className="break-all">payment {attempt.paymentId}</p>
                  ) : null}
                </div>
                {attempt.errorMessage ? (
                  <p className="mt-2 break-words rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-[12px] leading-relaxed text-[#dbdee1]">
                    {attempt.errorMessage}
                  </p>
                ) : null}
                {attempt.giftUrl ? (
                  <p className="mt-2">
                    <a
                      href={attempt.giftUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all font-mono text-[11.5px] text-[#57F287] underline decoration-discord-green/40 underline-offset-2 hover:text-white"
                    >
                      {attempt.giftUrl}
                    </a>
                  </p>
                ) : null}
                {attempt.redirectUrl ? (
                  <a
                    href={attempt.redirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={clsx(
                      SECONDARY_BUTTON,
                      "mt-2.5 h-8 px-3 text-[12px]",
                    )}
                  >
                    Open payment verification
                  </a>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      {canRetry ? (
        <div className="mt-3">
          {needsAck ? (
            <label className="mb-2 flex items-start gap-2 text-[12px] leading-relaxed text-[#f0d391]">
              <input
                type="checkbox"
                checked={ackUnknown}
                onChange={(event) => setAckUnknown(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[#5865F2]"
              />
              I checked the purchasing Discord account (purchase history /
              gifts / entitlements) and want to attempt the purchase again.
            </label>
          ) : null}
          {error ? (
            <p
              role="alert"
              className="mb-2 rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2 text-[12px] leading-relaxed text-[#fda4a6]"
            >
              {error}
            </p>
          ) : null}
          {retryNote ? (
            <p className="mb-2 rounded-lg border border-blurple/35 bg-blurple/10 px-3 py-2 text-[12px] leading-relaxed text-[#c9cdfb]">
              {retryNote}
            </p>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRetry()}
            className={clsx(PRIMARY_BUTTON, "h-9 w-full px-4 text-[12.5px]")}
          >
            {busy ? "Purchasing on Discord…" : "Retry Discord purchase"}
          </button>
          <p className="mt-2 text-[11.5px] leading-relaxed text-subtle">
            Buys the exact SKU again with the configured Discord account and
            payment source. On success the gift link is delivered instantly and
            the buyer is notified.
          </p>
        </div>
      ) : null}
      {retryNote && !canRetry ? (
        <p className="mt-2 rounded-lg border border-blurple/35 bg-blurple/10 px-3 py-2 text-[12px] leading-relaxed text-[#c9cdfb]">
          {retryNote}
        </p>
      ) : null}
      {error && !canRetry ? (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2 text-[12px] leading-relaxed text-[#fda4a6]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DeliverPanel({
  detail,
  onUpdated,
  onUnauthorized,
}: {
  detail: AdminOrderDetail;
  onUpdated: (order: AdminOrderDetail) => void;
  onUnauthorized: () => void;
}) {
  const [payload, setPayload] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setPayload("");
    setNote("");
    setError(null);
    setDone(false);
  }, [detail.id, detail.status]);

  const deliverable =
    detail.status === "pending_fulfillment" || detail.status === "paid";

  async function handleDeliver(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !deliverable) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const trimmedPayload = payload.trim();
      const trimmedNote = note.trim();
      const body: { deliveryPayload?: string; operatorNote?: string } = {};
      if (trimmedPayload) body.deliveryPayload = trimmedPayload;
      if (trimmedNote) body.operatorNote = trimmedNote;
      const response = await fetch(`/api/admin/orders/${detail.id}/fulfill`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setError(await readError(response, "Could not deliver the order."));
        return;
      }
      const result = (await response.json()) as { order: AdminOrderDetail };
      setDone(true);
      onUpdated(result.order);
    } catch {
      setError("Network error while delivering the order.");
    } finally {
      setBusy(false);
    }
  }

  if (!deliverable) {
    return (
      <div className="border-t border-white/[0.07] pt-4">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-muted">
          Delivery
        </h3>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          {detail.status === "delivered"
            ? `Released ${detail.deliveredAt ? formatDateTimeUtc(detail.deliveredAt) : "earlier"}. The receipt was dispatched to ${detail.buyerEmail}.`
            : detail.status === "expired"
              ? "Quote expired before any confirmed payment. No delivery action is available."
              : detail.status === "refunded"
                ? "Order is refunded and closed."
                : "This order becomes deliverable once payment is confirmed."}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleDeliver} className="border-t border-white/[0.07] pt-4">
      <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-muted">
        Release delivery
      </h3>
      <label
        htmlFor="delivery-payload"
        className="mt-3 block text-[12.5px] font-medium text-[#dbdee1]"
      >
        Delivery link or code{" "}
        <span className="font-normal text-subtle">
          (optional — leave blank for ticket instructions)
        </span>
      </label>
      <textarea
        id="delivery-payload"
        name="deliveryPayload"
        rows={3}
        maxLength={2000}
        value={payload}
        onChange={(event) => setPayload(event.target.value)}
        placeholder="https://… or a download key"
        className={clsx(INPUT_CLASS, "mt-1.5 resize-y py-2 font-mono text-[12px] leading-relaxed")}
      />
      <label
        htmlFor="deliver-note"
        className="mt-3 block text-[12.5px] font-medium text-[#dbdee1]"
      >
        Operator note{" "}
        <span className="font-normal text-subtle">
          (optional — logged and shown on the order)
        </span>
      </label>
      <input
        id="deliver-note"
        name="operatorNote"
        type="text"
        maxLength={1000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="e.g. Sent via Studio Bundle download portal"
        className={clsx(INPUT_CLASS, "mt-1.5 h-10")}
      />
      <p className="mt-2 text-[11.5px] leading-relaxed text-subtle">
        Payloads are encrypted with AES-256-GCM before storage. Delivering
        writes a log entry, reveals the payload on the buyer&rsquo;s order page,
        and sends the receipt email.
      </p>
      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2 text-[12.5px] text-[#fda4a6]"
        >
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg border border-discord-green/40 bg-discord-green/10 px-3 py-2 text-[12.5px] text-[#57F287]">
          <CheckIcon className="h-3.5 w-3.5" />
          Order delivered. Receipt dispatched to {detail.buyerEmail}.
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className={clsx(PRIMARY_BUTTON, "mt-4 h-11 w-full px-4 text-[13.5px]")}
      >
        {busy ? "Delivering…" : "Mark delivered & send receipt"}
        <ArrowRightIcon className="h-4 w-4" />
      </button>
    </form>
  );
}

function OrderDetailPanel({
  detail,
  adapter,
  loading,
  onUpdated,
  onUnauthorized,
}: {
  detail: AdminOrderDetail | null;
  adapter: string;
  loading: boolean;
  onUpdated: (order: AdminOrderDetail) => void;
  onUnauthorized: () => void;
}) {
  const [note, setNote] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundNote, setRefundNote] = useState("");
  const [refunding, setRefunding] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const lastDetailId = useRef<string | null>(null);

  useEffect(() => {
    if (detail && detail.id !== lastDetailId.current) {
      lastDetailId.current = detail.id;
      setNote(detail.operatorNote ?? "");
      setNoteError(null);
      setNoteSaved(false);
      setRefundOpen(false);
      setRefundNote("");
      setRefundError(null);
    }
  }, [detail]);

  if (!detail) {
    return (
      <div className="rounded-2xl border border-dashed border-white/[0.12] px-6 py-12 text-center">
        <p className="text-[15px] font-semibold text-white">
          {loading ? "Loading order…" : "Select an order to inspect it."}
        </p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
          You&rsquo;ll see the payment record, fulfillment log, and delivery
          controls here.
        </p>
      </div>
    );
  }

  async function saveNote() {
    if (!detail || savingNote) return;
    setSavingNote(true);
    setNoteError(null);
    setNoteSaved(false);
    try {
      const response = await fetch(`/api/admin/orders/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatorNote: note.trim() }),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setNoteError(await readError(response, "Could not save the note."));
        return;
      }
      const result = (await response.json()) as { order: AdminOrderDetail };
      setNoteSaved(true);
      onUpdated(result.order);
    } catch {
      setNoteError("Network error while saving the note.");
    } finally {
      setSavingNote(false);
    }
  }

  async function refund() {
    if (!detail || refunding) return;
    setRefunding(true);
    setRefundError(null);
    try {
      const response = await fetch(`/api/admin/orders/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "refunded",
          note: refundNote.trim() || undefined,
        }),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setRefundError(
          await readError(response, "Could not mark the order refunded."),
        );
        return;
      }
      const result = (await response.json()) as { order: AdminOrderDetail };
      setRefundOpen(false);
      setRefundNote("");
      onUpdated(result.order);
    } catch {
      setRefundError("Network error while refunding the order.");
    } finally {
      setRefunding(false);
    }
  }

  const canRefund = REFUNDABLE.includes(detail.status);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-surface">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] bg-[#14101d] px-5 py-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
            Order record
          </p>
          <h2 className="mt-1 font-mono text-[17px] font-bold tracking-[-0.01em] text-white">
            {detail.orderNumber}
          </h2>
        </div>
        <StatusBadge status={detail.status} />
      </div>

      <div className="px-5 py-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-[#14101d]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={detail.item.assetUrl}
              alt=""
              className="h-full w-full object-contain p-1.5"
            />
          </div>
          <div className="min-w-0">
            <p className="text-[16px] font-bold leading-tight text-white">
              {detail.item.name}
            </p>
            <p className="mt-1 text-[12px] text-muted">
              {detail.item.categoryLabel} · {detail.item.collection}
            </p>
            <p className="mt-1 font-mono text-[11px] text-subtle">
              SKU {detail.item.skuId}
            </p>
          </div>
        </div>

        <p className="mt-4 flex flex-wrap items-baseline gap-x-2 text-[12.5px] text-muted">
          Buyer
          <span className="break-all font-mono text-[12px] text-[#dbdee1]">
            {detail.buyerEmail}
          </span>
        </p>

        <dl className="mt-4 flex flex-col border-t border-white/[0.06]">
          <FieldRow label="Status">{STATUS_LABELS[detail.status]}</FieldRow>
          <FieldRow label="Payment rail">
            {detail.paymentMode === "live" ? "Live LTC" : "Sandbox mock"}
          </FieldRow>
          <FieldRow label="Quote">
            {formatUsd(detail.quoteUsdCents)} @ {formatRate(detail.ltcUsdRate)} USD/LTC
          </FieldRow>
          <FieldRow label="Expected">{detail.expectedLtcAmount} LTC</FieldRow>
          <FieldRow label="Received">{detail.receivedLtcAmount} LTC</FieldRow>
          <FieldRow label="Confirmations">
            {detail.confirmations} / {detail.requiredConfirmations}
          </FieldRow>
          <FieldRow label="Opened">{formatDateTimeUtc(detail.createdAt)}</FieldRow>
          <FieldRow label="Quote expiry">{formatDateTimeUtc(detail.expiresAt)}</FieldRow>
          <FieldRow label="Delivered">
            {detail.deliveredAt ? formatDateTimeUtc(detail.deliveredAt) : "—"}
          </FieldRow>
        </dl>

        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-white/[0.06] bg-[#14101d] p-3.5">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Deposit address
            </p>
            <div className="mt-1 flex items-start justify-between gap-3">
              <p className="break-all font-mono text-[11.5px] leading-relaxed text-[#dbdee1]">
                {detail.ltcAddress}
              </p>
              <CopyAction
                text={detail.ltcAddress}
                label="Copy"
                iconOnly
                ariaLabel="Copy deposit address"
              />
            </div>
          </div>
          <div className="border-t border-white/[0.05] pt-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Transaction
            </p>
            {detail.txid ? (
              <div className="mt-1 flex items-start justify-between gap-3">
                <p className="break-all font-mono text-[11.5px] leading-relaxed text-[#dbdee1]">
                  {detail.txid}
                </p>
                <CopyAction text={detail.txid} label="Copy" iconOnly ariaLabel="Copy transaction id" />
              </div>
            ) : (
              <p className="mt-1 font-mono text-[11.5px] text-subtle">
                No transaction observed yet.
              </p>
            )}
          </div>
        </div>

        {detail.deliveryPayload ? (
          <div className="mt-4">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Delivery payload (decrypted)
            </p>
            <div className="mt-1.5 flex items-start justify-between gap-3 rounded-xl border border-discord-green/35 bg-discord-green/[0.07] px-3 py-2.5">
              <p className="break-all font-mono text-[12px] leading-relaxed text-[#b8f5c9]">
                {detail.deliveryPayload}
              </p>
              <CopyAction
                text={detail.deliveryPayload}
                label="Copy"
                iconOnly
                ariaLabel="Copy delivery payload"
              />
            </div>
          </div>
        ) : null}

        <div className="mt-4">
          <label
            htmlFor="operator-note"
            className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle"
          >
            Operator note
          </label>
          <textarea
            id="operator-note"
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setNoteSaved(false);
            }}
            placeholder="Internal note stored on the order"
            className={clsx(INPUT_CLASS, "mt-1.5 resize-y py-2 leading-relaxed")}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void saveNote()}
              disabled={savingNote}
              className={clsx(SECONDARY_BUTTON, "h-8 px-3 text-[12px]")}
            >
              {savingNote ? "Saving…" : "Save note"}
            </button>
            {noteSaved ? (
              <span className="text-[12px] font-medium text-discord-green">
                Note saved
              </span>
            ) : null}
            {noteError ? (
              <span role="alert" className="text-[12px] text-discord-red">
                {noteError}
              </span>
            ) : null}
          </div>
        </div>

        <PurchaseAttemptsPanel
          detail={detail}
          adapter={adapter}
          onUpdated={onUpdated}
          onUnauthorized={onUnauthorized}
        />

        <div className="mt-5">
          <DeliverPanel
            detail={detail}
            onUpdated={onUpdated}
            onUnauthorized={onUnauthorized}
          />
        </div>

        <div className="mt-5 border-t border-white/[0.07] pt-4">
          {!canRefund ? (
            <p className="text-[12px] text-subtle">
              {detail.status === "refunded"
                ? "This order is already marked refunded."
                : "Only paid or in-progress orders can be marked refunded."}
            </p>
          ) : !refundOpen ? (
            <button
              type="button"
              onClick={() => setRefundOpen(true)}
              className="rounded-lg text-[12.5px] font-medium text-muted underline decoration-white/20 underline-offset-4 transition hover:text-white"
            >
              Mark order refunded…
            </button>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#14101d] p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
                Mark refunded · {detail.orderNumber}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">
                This closes the order and stops monitoring. It does not send LTC
                back automatically — settle the refund out-of-band.
              </p>
              <input
                type="text"
                value={refundNote}
                onChange={(event) => setRefundNote(event.target.value)}
                maxLength={1000}
                placeholder="Refund reference or note (optional)"
                className={clsx(INPUT_CLASS, "mt-3 h-10")}
              />
              {refundError ? (
                <p role="alert" className="mt-2 text-[12px] text-discord-red">
                  {refundError}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={refunding}
                  onClick={() => void refund()}
                  className={clsx(PRIMARY_BUTTON, "h-9 px-4 text-[12.5px]")}
                >
                  {refunding ? "Refunding…" : "Confirm refund"}
                </button>
                <button
                  type="button"
                  disabled={refunding}
                  onClick={() => {
                    setRefundOpen(false);
                    setRefundError(null);
                  }}
                  className={clsx(SECONDARY_BUTTON, "h-9 px-4 text-[12.5px]")}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 border-t border-white/[0.07] pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
            Fulfillment log
          </h3>
          {detail.logs.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-subtle">No entries yet.</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3">
              {detail.logs.map((log) => (
                <li key={log.id} className="flex gap-2.5 text-[12px] leading-relaxed">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blurple"
                  />
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] font-medium text-[#dbdee1]">
                      {log.action}{" "}
                      <span className="text-subtle">· {log.actor}</span>
                    </p>
                    {log.note ? (
                      <p className="mt-0.5 break-words text-muted">{log.note}</p>
                    ) : null}
                    <p className="mt-0.5 font-mono text-[10.5px] text-subtle">
                      {formatDateTimeUtc(log.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminOrdersConsole({ username }: { username: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [orders, setOrders] = useState<AdminOrderSummary[]>([]);
  const [counts, setCounts] = useState<StatusCounts | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [adapter, setAdapter] = useState("manual_queue");
  const [loggingOut, setLoggingOut] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const goToLogin = useCallback(() => {
    router.replace("/admin/login");
    router.refresh();
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadList = useCallback(
    async (silent = false) => {
      if (!silent) setListLoading(true);
      try {
        const params = new URLSearchParams({ status: filter, limit: "100" });
        if (debouncedQuery) params.set("q", debouncedQuery);
        const response = await fetch(`/api/admin/orders?${params.toString()}`, {
          cache: "no-store",
        });
        if (response.status === 401) {
          goToLogin();
          return;
        }
        if (!response.ok) {
          if (!silent) setListError(await readError(response, "Could not load orders."));
          return;
        }
        const data = (await response.json()) as {
          orders: AdminOrderSummary[];
          counts: StatusCounts;
          fulfillment?: { adapter?: string };
        };
        setOrders(data.orders);
        setCounts(data.counts);
        if (data.fulfillment?.adapter) setAdapter(data.fulfillment.adapter);
        setListError(null);
        setLastLoadedAt(Date.now());
      } catch {
        if (!silent) setListError("Network error while loading orders.");
      } finally {
        if (!silent) setListLoading(false);
      }
    },
    [filter, debouncedQuery, goToLogin],
  );

  const loadDetail = useCallback(
    async (id: string, silent = false) => {
      if (!silent) setDetailLoading(true);
      try {
        const response = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
          cache: "no-store",
        });
        if (response.status === 401) {
          goToLogin();
          return;
        }
        if (response.status === 404) {
          if (!silent && selectedRef.current === id) {
            setDetail(null);
            setDetailError("That order no longer exists.");
          }
          return;
        }
        if (!response.ok) {
          if (!silent && selectedRef.current === id) {
            setDetailError(await readError(response, "Could not load the order."));
          }
          return;
        }
        const data = (await response.json()) as { order: AdminOrderDetail };
        if (!silent || selectedRef.current === id) {
          setDetail(data.order);
          setDetailError(null);
        }
      } catch {
        if (!silent && selectedRef.current === id) {
          setDetailError("Network error while loading the order.");
        }
      } finally {
        if (!silent) setDetailLoading(false);
      }
    },
    [goToLogin],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadList(true);
      const id = selectedRef.current;
      if (id) void loadDetail(id, true);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadList, loadDetail]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } catch {
      // Even if the call fails, send the operator back to sign-in.
    }
    goToLogin();
  }

  function handleUpdated(order: AdminOrderDetail) {
    setDetail(order);
    void loadList(true);
  }

  const totalCount = counts?.total ?? 0;

  const emptyMessage = useMemo(() => {
    if (debouncedQuery) return `No orders match “${debouncedQuery}”.`;
    if (filter === "all") return "No orders yet.";
    return `No orders in ${STATUS_LABELS[filter].toLowerCase()}.`;
  }, [debouncedQuery, filter]);

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pb-24 pt-7 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            {BRAND.name} · Operator console
          </p>
          <h1 className="mt-2 text-[28px] font-bold leading-[1.05] tracking-[-0.02em] text-white sm:text-[36px]">
            Orders &amp; fulfillment
          </h1>
          <p className="mt-2 max-w-[560px] text-[13px] leading-relaxed text-muted">
            Confirmed LTC orders enter{" "}
            {adapter === "discord_gift"
              ? "automatic Discord gift fulfillment — the exact SKU is bought with the configured account and its gift link is delivered."
              : "the manual fulfillment queue. Paste a delivery link or code and release it to the buyer."}
          </p>
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-muted">
            <span
              aria-hidden="true"
              className={clsx(
                "h-1.5 w-1.5 rounded-full",
                adapter === "discord_gift" ? "bg-discord-green" : "bg-subtle",
              )}
            />
            Fulfillment adapter:{" "}
            <span className="font-mono text-[#dbdee1]">{adapter}</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Signed in
            </p>
            <p className="font-mono text-[12px] text-[#dbdee1]">{username}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className={clsx(SECONDARY_BUTTON, "h-10 px-3.5 text-[12.5px]")}
          >
            <LogoutIcon className="h-3.5 w-3.5" />
            {loggingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>

      {/* Filters + search */}
      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Filter orders by status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {FILTERS.map((key) => {
            const count = key === "all" ? totalCount : (counts?.[key] ?? 0);
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(key)}
                className={clsx(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                  active
                    ? "border-blurple/50 bg-blurple/15 text-[#c9cdfb]"
                    : "border-white/[0.07] bg-white/[0.025] text-muted hover:border-white/[0.14] hover:text-white",
                )}
              >
                {key === "all" ? "All" : STATUS_LABELS[key]}
                <span
                  className={clsx(
                    "rounded px-1.5 text-[11px] tabular-nums",
                    active ? "bg-blurple/25 text-white" : "bg-white/[0.06] text-subtle",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative block w-full lg:w-64">
            <span className="sr-only">Search orders</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Order #, email, txid, SKU"
              className={clsx(INPUT_CLASS, "h-9")}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              void loadList();
              if (selectedId) void loadDetail(selectedId);
            }}
            aria-label="Refresh orders"
            title="Refresh orders"
            className={clsx(
              SECONDARY_BUTTON,
              "h-9 w-9 shrink-0 !p-0",
            )}
          >
            <RefreshIcon className={clsx("h-3.5 w-3.5", listLoading && "animate-spin")} />
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* List */}
        <div className="xl:col-span-7">
          {listError ? (
            <div
              role="alert"
              className="mb-3 rounded-xl border border-discord-red/40 bg-discord-red/10 px-4 py-3 text-[13px] text-[#fda4a6]"
            >
              {listError}
            </div>
          ) : null}

          <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-surface">
            <div className="hidden grid-cols-12 gap-3 border-b border-white/[0.07] bg-[#14101d] px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle md:grid">
              <span className="col-span-3">Order</span>
              <span className="col-span-3">Buyer</span>
              <span className="col-span-3">Collectible</span>
              <span className="col-span-2">Status</span>
              <span className="col-span-1 text-right">LTC</span>
            </div>

            {orders.length === 0 && !listLoading ? (
              <div className="px-5 py-12 text-center">
                <p className="text-[15px] font-semibold text-white">{emptyMessage}</p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                  {filter === "all" && !debouncedQuery
                    ? "Orders placed through the storefront checkout land here automatically."
                    : "Try another status filter or clear the search."}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.05]">
                {orders.map((order) => {
                  const active = selectedId === order.id;
                  return (
                    <li key={order.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(order.id)}
                        aria-pressed={active}
                        className={clsx(
                          "grid w-full grid-cols-1 gap-1.5 px-4 py-3.5 text-left transition md:grid-cols-12 md:items-center md:gap-3",
                          active
                            ? "bg-blurple/[0.14] shadow-[inset_2px_0_0_0_#5865F2]"
                            : "hover:bg-white/[0.035]",
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 md:col-span-3 md:block">
                          <span className="font-mono text-[11.5px] font-medium text-white">
                            {order.orderNumber}
                          </span>
                          <span className="block font-mono text-[10.5px] text-subtle md:mt-0.5">
                            {formatDateTimeUtc(order.createdAt)}
                          </span>
                        </span>
                        <span className="truncate text-[12.5px] text-[#dbdee1] md:col-span-3">
                          {order.buyerEmail}
                        </span>
                        <span className="min-w-0 md:col-span-3">
                          <span className="block truncate text-[12.5px] font-medium text-white">
                            {order.item.name}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-subtle">
                            {order.item.categoryLabel} · {order.item.collection}
                          </span>
                        </span>
                        <span className="md:col-span-2">
                          <StatusBadge status={order.status} />
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#dbdee1] md:col-span-1 md:text-right">
                          {order.expectedLtcAmount}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {listLoading && orders.length === 0 ? (
              <div className="px-5 py-12 text-center text-[12.5px] text-muted">
                Loading orders…
              </div>
            ) : null}
          </div>
          <p className="mt-2.5 px-1 text-[11.5px] text-subtle">
            Showing {orders.length} of {totalCount} order{totalCount === 1 ? "" : "s"}
            {filter !== "all"
              ? ` · filtered: ${STATUS_LABELS[filter].toLowerCase()}`
              : ""}
            {lastLoadedAt
              ? ` · refreshed ${new Date(lastLoadedAt).toLocaleTimeString("en-US", { hour12: false })}`
              : ""}
          </p>
        </div>

        {/* Detail */}
        <div className="xl:col-span-5">
          <div className="flex flex-col gap-3 xl:sticky xl:top-20">
            {detailError ? (
              <div
                role="alert"
                className="rounded-xl border border-discord-red/40 bg-discord-red/10 px-4 py-3 text-[13px] text-[#fda4a6]"
              >
                {detailError}
              </div>
            ) : null}
            <OrderDetailPanel
              detail={detail}
              adapter={adapter}
              loading={detailLoading}
              onUpdated={handleUpdated}
              onUnauthorized={goToLogin}
            />
            {selectedId && detail && detail.id !== selectedId ? (
              <p className="px-1 text-[11.5px] text-subtle">Loading selected order…</p>
            ) : null}
            {selectedId ? (
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="inline-flex w-fit items-center gap-1.5 rounded-lg px-1 py-1 text-[12px] font-medium text-muted transition hover:text-white"
              >
                <CloseIcon className="h-3 w-3" />
                Clear selection
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
