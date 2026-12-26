"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ShopItemDTO } from "@/lib/types";
import { ArrowRightIcon } from "./checkout/CheckoutUi";
import { CloseIcon } from "./icons";

interface ApiErrorShape {
  error?: string;
  code?: string;
  details?: Record<string, string>;
}

export function CheckoutDialog({
  item,
  onClose,
}: {
  item: ShopItemDTO;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const payable =
    item.price.currency === "USD" &&
    Number.isSafeInteger(item.price.amountCents) &&
    item.price.amountCents > 0;
  const showOfficialStrike =
    payable &&
    item.price.officialCents > 0 &&
    item.price.officialCents !== item.price.amountCents;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.querySelector<HTMLInputElement>("#checkout-email")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !payable) return;
    setError(null);
    setFieldError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skuId: item.skuId, buyerEmail: email }),
      });
      const payload = (await response.json().catch(() => ({}))) as
        | { order?: { id: string } }
        | ApiErrorShape;
      if (!response.ok) {
        const shape = payload as ApiErrorShape;
        setFieldError(shape.details?.buyerEmail ?? shape.details?.skuId ?? null);
        setError(shape.error ?? "Could not create the order. Please try again.");
        setSubmitting(false);
        return;
      }
      const order = (payload as { order?: { id: string } }).order;
      if (!order?.id) {
        setError("The order response was incomplete. Please try again.");
        setSubmitting(false);
        return;
      }
      router.push(`/order/${order.id}`);
    } catch {
      setError("Network error while creating the order. Please try again.");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-title"
        className="relative max-h-[92vh] w-full max-w-[440px] overflow-y-auto rounded-t-2xl border border-gold/15 bg-[#0a1020] shadow-popover animate-fade-in sm:rounded-2xl"
      >
        <div className="flex items-start gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-gold/20 bg-[#070b16]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.assetUrl}
              alt=""
              className="h-full w-full object-contain p-1"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-gold/85">
              Checkout · {item.categoryLabel} · {item.collection}
            </p>
            <h2
              id="checkout-title"
              className="mt-1 truncate font-display text-[18px] font-bold leading-tight tracking-[-0.02em] text-[#fbf8f0]"
            >
              {item.name}
            </h2>
            <p className="mt-1 font-mono text-[11px] text-subtle">{item.skuId}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 py-5">
          <div className="flex items-baseline justify-between gap-4 rounded-xl border border-gold/20 bg-[#070b16] px-4 py-3">
            <span className="text-[12.5px] font-medium text-muted">
              Today&rsquo;s price
            </span>
            <span className="flex items-baseline gap-2">
              {showOfficialStrike && (
                <span className="text-[12px] tabular-nums text-subtle line-through decoration-[#667089]">
                  {item.price.officialDisplay}
                </span>
              )}
              <span className="font-display text-[24px] font-bold leading-none tabular-nums text-gold-bright">
                {item.price.display}
              </span>
            </span>
          </div>

          {payable ? (
            <>
              <label
                htmlFor="checkout-email"
                className="mt-5 block text-[12px] font-semibold uppercase tracking-[0.08em] text-muted"
              >
                Email for receipt &amp; tracking link
              </label>
              <input
                id="checkout-email"
                name="buyerEmail"
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? "checkout-email-error" : "checkout-email-hint"}
                className="mt-2 h-11 w-full rounded-xl border border-white/[0.09] bg-[#070b16] px-3 text-[14px] text-[#fbf8f0] outline-none transition placeholder:text-subtle focus:border-gold/60 focus:ring-2 focus:ring-gold/15"
              />
              {fieldError ? (
                <p
                  id="checkout-email-error"
                  role="alert"
                  className="mt-2 text-[12.5px] text-discord-red"
                >
                  {fieldError}
                </p>
              ) : (
                <p id="checkout-email-hint" className="mt-2 text-[12px] leading-relaxed text-muted">
                  Next we lock a 15-minute Litecoin quote and give you an exact
                  amount and a deposit address. No account needed.
                </p>
              )}

              {error ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2 text-[12.5px] leading-relaxed text-[#fda4a6]"
                >
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="gold-button mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-bold transition active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? "Reserving quote…" : "Reserve LTC quote"}
                <ArrowRightIcon className="h-4 w-4" />
              </button>

              <p className="mt-3 text-center text-[11.5px] text-subtle">
                Litecoin only · Price locked at order time · Digital delivery
              </p>
            </>
          ) : (
            <>
              <div className="mt-4 rounded-lg border border-discord-yellow/35 bg-discord-yellow/10 px-3.5 py-3 text-[12.5px] leading-relaxed text-[#f6d58a]">
                {item.price.currency === "ORBS"
                  ? `This collectible is priced in Orbs (${item.price.display}) and can’t be bought with LTC at checkout.`
                  : "This collectible has no payable USD price yet. An operator can set a custom price first."}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-5 text-[14px] font-semibold text-ink transition hover:border-white/[0.16] hover:bg-white/[0.06]"
              >
                Back to preview
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
