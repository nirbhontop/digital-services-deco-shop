"use client";

import { useEffect, useRef, useState, type SVGProps } from "react";
import clsx from "clsx";
import QRCode from "qrcode";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  STATUS_LABELS,
  type OrderStatusValue,
} from "@/lib/order-status";
import { CheckIcon, CopyIcon } from "../icons";

type IconProps = SVGProps<SVGSVGElement>;

const iconBase = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  viewBox: "0 0 24 24",
  "aria-hidden": true,
};

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...iconBase} {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...iconBase} {...props}>
      <path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" />
    </svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...iconBase} {...props}>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
    </svg>
  );
}

export function LogoutIcon(props: IconProps) {
  return (
    <svg {...iconBase} {...props}>
      <path d="M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H10M14 8l4 4-4 4M18 12H9" />
    </svg>
  );
}

interface CopyActionProps {
  text: string;
  label?: string;
  iconOnly?: boolean;
  className?: string;
  ariaLabel?: string;
}

/** Compact copy button styled for the Discord-native dark surfaces. */
export function CopyAction({
  text,
  label = "Copy",
  iconOnly = false,
  className,
  ariaLabel,
}: CopyActionProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  async function handleCopy() {
    if (timerRef.current) clearTimeout(timerRef.current);
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopied(true);
    timerRef.current = setTimeout(() => setCopied(false), 1800);
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={ariaLabel ?? `${label}: ${text.slice(0, 48)}`}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
        iconOnly ? "h-8 w-8" : "h-8 px-3",
        copied
          ? "border-discord-green/50 bg-discord-green/10 text-discord-green"
          : "border-white/[0.08] bg-white/[0.035] text-ink hover:border-white/[0.16] hover:bg-white/[0.07]",
        className,
      )}
    >
      {copied ? (
        <CheckIcon className="h-3.5 w-3.5" />
      ) : (
        <CopyIcon className="h-3.5 w-3.5" />
      )}
      {!iconOnly && <span>{copied ? "Copied" : label}</span>}
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

/** Renders a real QR code locally as a data URL on a white tile. */
export function QrCode({
  value,
  size = 176,
  label,
}: {
  value: string;
  size?: number;
  label: string;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: size * 2,
      color: { dark: "#0D0A14", light: "#FFFFFF" },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  return (
    <div
      className="flex items-center justify-center rounded-xl bg-white p-2 shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
      style={{ width: size + 16, height: size + 16 }}
    >
      {dataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={dataUrl}
          alt={label}
          width={size}
          height={size}
          className="block h-full w-full rounded-md"
        />
      ) : (
        <span className="text-[11px] font-medium text-[#6d6f78]">
          Generating QR…
        </span>
      )}
    </div>
  );
}

const STATUS_STYLES: Record<OrderStatusValue, string> = {
  pending_payment:
    "border-discord-yellow/40 bg-discord-yellow/10 text-discord-yellow",
  confirming: "border-blurple/50 bg-blurple/15 text-[#c9cdfb]",
  paid: "border-blurple/40 bg-blurple/10 text-[#c9cdfb]",
  pending_fulfillment: "border-blurple/40 bg-blurple/10 text-[#c9cdfb]",
  delivered: "border-discord-green/40 bg-discord-green/10 text-[#57F287]",
  expired: "border-white/[0.1] bg-white/[0.04] text-muted",
  refunded: "border-white/[0.1] bg-white/[0.04] text-muted",
};

const DOT_STYLES: Record<OrderStatusValue, string> = {
  pending_payment: "bg-discord-yellow animate-pulse",
  confirming: "bg-blurple animate-pulse",
  paid: "bg-blurple animate-pulse",
  pending_fulfillment: "bg-blurple animate-pulse",
  delivered: "bg-discord-green",
  expired: "bg-subtle",
  refunded: "bg-subtle",
};

export function StatusBadge({
  status,
  className,
}: {
  status: OrderStatusValue;
  className?: string;
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none",
        STATUS_STYLES[status],
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={clsx("h-1.5 w-1.5 rounded-full", DOT_STYLES[status])}
      />
      {STATUS_LABELS[status]}
    </span>
  );
}
