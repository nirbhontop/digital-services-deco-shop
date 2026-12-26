"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import clsx from "clsx";
import { CheckIcon, CopyIcon } from "./icons";
import { copyTextToClipboard } from "@/lib/clipboard";

type CopyState = "idle" | "copied" | "error";

interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  variant?: "primary" | "outline" | "compact";
  className?: string;
  ariaLabel?: string;
}

const VARIANT_CLASSES: Record<NonNullable<CopyButtonProps["variant"]>, string> = {
  primary:
    "inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blurple px-5 text-[14px] font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
  outline:
    "inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3.5 text-[13px] font-medium text-ink transition hover:border-white/[0.16] hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60",
  compact:
    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.035] px-2.5 text-[12px] font-medium text-ink transition hover:border-white/[0.16] hover:bg-white/[0.07] active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60",
};

export function CopyButton({
  text,
  label = "Copy order",
  copiedLabel = "Copied",
  variant = "compact",
  className,
  ariaLabel,
}: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (timerRef.current) clearTimeout(timerRef.current);
      const ok = await copyTextToClipboard(text);
      setState(ok ? "copied" : "error");
      timerRef.current = setTimeout(() => setState("idle"), ok ? 2000 : 2800);
    },
    [text],
  );

  const isCopied = state === "copied";
  const isError = state === "error";
  const displayLabel = isCopied
    ? copiedLabel
    : isError
      ? "Copy failed"
      : label;
  const resolvedAriaLabel = isCopied
    ? `${copiedLabel} — ${ariaLabel ?? label}`
    : isError
      ? "Copy failed"
      : (ariaLabel ?? `${label}: ${text}`);

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={resolvedAriaLabel}
      className={clsx(VARIANT_CLASSES[variant], className, {
        "!border-discord-green/50 !bg-discord-green/10 !text-discord-green":
          isCopied && variant !== "primary",
        "!border-discord-red/50 !text-discord-red": isError,
      })}
    >
      {isCopied ? (
        <CheckIcon className="h-4 w-4" />
      ) : (
        <CopyIcon className="h-4 w-4" />
      )}
      <span>{displayLabel}</span>
      <span className="sr-only" aria-live="polite">
        {isCopied ? "Copied to clipboard" : isError ? "Copy failed" : ""}
      </span>
    </button>
  );
}
