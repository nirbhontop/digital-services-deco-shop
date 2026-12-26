"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";
import type {
  FrameConfig,
  FrameLayerConfig,
  FrameLayerOrder,
} from "@/lib/types";
import { RetryIcon, UnavailableIcon } from "./icons";

interface ProfileFrameShellProps {
  frame: FrameConfig;
  children: ReactNode;
  className?: string;
}

/**
 * Renders a real Discord profile frame around a profile card using the same
 * geometry Discord uses: the outer box is the full frame artboard
 * (innerWidth + 2 * overflowHorizontal) and the card is inset by the frame's
 * overflow on each side. Sizing is expressed in percentages/cqw so it scales
 * identically at card, thumbnail and inspector widths.
 */
function layerStyle(layer: FrameLayerConfig): CSSProperties {
  const isCenterOrRail =
    layer.layerType === "rail" || layer.anchor === "center";
  if (isCenterOrRail) {
    return {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      objectFit: "fill",
    };
  }
  if (layer.anchor === "bottom") {
    return {
      position: "absolute",
      bottom: 0,
      left: 0,
      width: "100%",
      height: "auto",
      maxHeight: "100%",
      objectFit: "cover",
      objectPosition: "bottom",
    };
  }
  return {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "auto",
    maxHeight: "100%",
    objectFit: "cover",
    objectPosition: "top",
  };
}

/** Paint order within an order layer: center/rail, then top, then bottom. */
function paintRank(layer: FrameLayerConfig): number {
  if (layer.layerType === "rail" || layer.anchor === "center") return 0;
  return layer.anchor === "top" ? 1 : 2;
}

function orderedLayers(
  layers: readonly FrameLayerConfig[],
  order: FrameLayerOrder,
): FrameLayerConfig[] {
  return layers
    .filter((layer) => layer.order === order)
    .slice()
    .sort((a, b) => paintRank(a) - paintRank(b));
}

function withRetry(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  return `${url}${url.includes("?") ? "&" : "?"}_retry=${attempt}`;
}

export function ProfileFrameShell({
  frame,
  children,
  className,
}: ProfileFrameShellProps) {
  const [attempt, setAttempt] = useState(0);
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  useEffect(() => {
    setAttempt(0);
    setFailedUrls(new Set());
  }, [frame]);

  const layers = frame.layers ?? [];
  if (layers.length === 0) return <>{children}</>;

  const fullWidth = frame.innerWidth + 2 * frame.overflowHorizontal;
  if (!Number.isFinite(fullWidth) || fullWidth <= 0) return <>{children}</>;

  const padX = (frame.overflowHorizontal / fullWidth) * 100;
  const padTop = (frame.overflowTop / fullWidth) * 100;
  const padBottom = (frame.overflowBottom / fullWidth) * 100;

  const renderLayerImages = (order: FrameLayerOrder) =>
    orderedLayers(layers, order).map((layer) => {
      if (failedUrls.has(layer.url)) return null;
      return (
        <img
          key={`${order}-${layer.id}-${attempt}`}
          src={withRetry(layer.url, attempt)}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="lazy"
          decoding="async"
          onError={() =>
            setFailedUrls((previous) => {
              if (previous.has(layer.url)) return previous;
              const next = new Set(previous);
              next.add(layer.url);
              return next;
            })
          }
          style={layerStyle(layer)}
          className="pointer-events-none max-w-none select-none"
        />
      );
    });

  return (
    <div className={clsx("cq relative w-full", className)}>
      {/* Back layers sit behind the card. */}
      <div
        className="pointer-events-none absolute inset-0 z-0 overflow-visible"
        aria-hidden="true"
      >
        {renderLayerImages("back")}
      </div>

      {/* Padded, container-query scoped card area. */}
      <div
        className="cq relative z-10 w-full"
        style={{
          paddingLeft: `${padX}%`,
          paddingRight: `${padX}%`,
          paddingTop: `${padTop}%`,
          paddingBottom: `${padBottom}%`,
        }}
      >
        {children}
      </div>

      {/* Front layers overlay the card. */}
      <div
        className="pointer-events-none absolute inset-0 z-[21] overflow-visible"
        aria-hidden="true"
      >
        {renderLayerImages("front")}
      </div>

      {failedUrls.size > 0 && (
        <span className="pointer-events-auto absolute bottom-1 right-1 z-30 inline-flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-md border border-white/[0.1] bg-[#111214] px-1.5 py-1 text-[10px] font-medium leading-none text-[#b5bac1] shadow">
          <UnavailableIcon className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {failedUrls.size === 1 ? "Frame layer unavailable" : "Frame layers unavailable"}
          </span>
          <button
            type="button"
            onClick={() => {
              setFailedUrls(new Set());
              setAttempt((value) => value + 1);
            }}
            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60"
            aria-label="Retry loading frame layers"
          >
            <RetryIcon className="h-3 w-3" />
            Retry
          </button>
        </span>
      )}
    </div>
  );
}
