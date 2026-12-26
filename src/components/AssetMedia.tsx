"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import clsx from "clsx";
import { RetryIcon, UnavailableIcon } from "./icons";

type LoadState = "loading" | "loaded" | "failed";

function withRetry(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  try {
    const base =
      typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(url, base);
    parsed.searchParams.set("_retry", String(attempt));
    return parsed.toString();
  } catch {
    return url;
  }
}

function animatedIsVideo(url: string, kind?: string | null): boolean {
  if (kind === "VIDEO") return true;
  if (kind === "IMAGE") return false;
  return /\.(webm|mp4)(\?|$)/i.test(url);
}

interface SwapMediaProps {
  staticUrl: string;
  animatedUrl?: string | null;
  animatedKind?: string | null;
  playing?: boolean;
  alt: string;
  fit?: "cover" | "contain";
  /** Must include a positioning class (relative / absolute …) and sizing. */
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
  unavailableLabel?: boolean;
  /**
   * "panel" fills the area (for big standalone media); "corner" keeps a
   * compact retry chip so transparent overlays stay legible when they fail.
   */
  fallback?: "panel" | "corner";
  /** Set false for transparent overlays that must not introduce a clip box. */
  clip?: boolean;
}

/**
 * Renders a real collectible asset. The static render shows immediately; when
 * `playing` is true the animated render (APNG/GIF or WebM) is mounted and
 * faded in over it, so heavy animations are only fetched while active.
 * Missing or broken assets fall back to a retryable "unavailable" state.
 */
export function SwapMedia({
  staticUrl,
  animatedUrl,
  animatedKind,
  playing = false,
  alt,
  fit = "cover",
  className,
  imgClassName,
  style,
  unavailableLabel = true,
  fallback = "panel",
  clip = true,
}: SwapMediaProps) {
  const [staticAttempt, setStaticAttempt] = useState(0);
  const [animAttempt, setAnimAttempt] = useState(0);
  const [staticState, setStaticState] = useState<LoadState>("loading");
  const [animState, setAnimState] = useState<LoadState>("loading");
  const [animFailed, setAnimFailed] = useState(false);
  const staticImgRef = useRef<HTMLImageElement>(null);
  const animImgRef = useRef<HTMLImageElement>(null);
  const animVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setStaticAttempt(0);
    setAnimAttempt(0);
    setStaticState("loading");
    setAnimState("loading");
    setAnimFailed(false);
  }, [staticUrl, animatedUrl]);

  const fitClass = fit === "cover" ? "object-cover" : "object-contain";
  const showAnimated = Boolean(playing && animatedUrl && !animFailed);
  const animatedSrc = animatedUrl ? withRetry(animatedUrl, animAttempt) : "";
  const video = showAnimated
    ? animatedIsVideo(animatedUrl ?? "", animatedKind)
    : false;

  // An image can finish loading before React hydrates and attaches onLoad
  // (especially the first visible cards). Reconcile from the DOM node so
  // already-loaded media becomes visible instead of staying at opacity-0.
  useEffect(() => {
    const image = staticImgRef.current;
    if (!image || !image.complete) return;
    setStaticState(image.naturalWidth > 0 ? "loaded" : "failed");
  }, [staticUrl, staticAttempt]);

  useEffect(() => {
    if (!showAnimated) return;
    if (video) {
      const element = animVideoRef.current;
      if (element && element.readyState >= 2) setAnimState("loaded");
      return;
    }
    const image = animImgRef.current;
    if (!image || !image.complete) return;
    if (image.naturalWidth > 0) {
      setAnimState("loaded");
    } else {
      setAnimFailed(true);
    }
  }, [showAnimated, video, animatedSrc]);
  const unavailable =
    staticState === "failed" &&
    !(showAnimated && animState === "loaded");

  const retry = useCallback(() => {
    if (staticState === "failed") {
      setStaticAttempt((attempt) => attempt + 1);
      setStaticState("loading");
    }
    if (animFailed) {
      setAnimAttempt((attempt) => attempt + 1);
      setAnimState("loading");
      setAnimFailed(false);
    }
  }, [staticState, animFailed]);

  return (
    <span
      className={clsx("block", clip && "overflow-hidden", className)}
      style={style}
    >
      {staticState !== "failed" && (
        <img
          ref={staticImgRef}
          key={`static-${staticAttempt}`}
          src={withRetry(staticUrl, staticAttempt)}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setStaticState("loaded")}
          onError={() => setStaticState("failed")}
          className={clsx(
            "pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-200",
            fitClass,
            staticState === "loaded" ? "opacity-100" : "opacity-0",
            imgClassName,
          )}
        />
      )}

      {showAnimated && video && (
        <video
          ref={animVideoRef}
          key={`video-${animAttempt}`}
          src={animatedSrc}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden="true"
          tabIndex={-1}
          onLoadedData={() => setAnimState("loaded")}
          onCanPlay={() => setAnimState("loaded")}
          onError={() => setAnimFailed(true)}
          className={clsx(
            "pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-200",
            fitClass,
            animState === "loaded" ? "opacity-100" : "opacity-0",
            imgClassName,
          )}
        />
      )}

      {showAnimated && !video && (
        <img
          ref={animImgRef}
          key={`anim-${animAttempt}`}
          src={animatedSrc}
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          draggable={false}
          onLoad={() => setAnimState("loaded")}
          onError={() => setAnimFailed(true)}
          className={clsx(
            "pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-200",
            fitClass,
            animState === "loaded" ? "opacity-100" : "opacity-0",
            imgClassName,
          )}
        />
      )}

      {unavailable && fallback === "panel" && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-raised px-2 text-center text-muted">
          <UnavailableIcon className="h-5 w-5 shrink-0" />
          {unavailableLabel && (
            <span className="text-[11px] leading-tight">Asset unavailable</span>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              retry();
            }}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#dbdee1] transition hover:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60"
          >
            <RetryIcon className="h-3 w-3" />
            Retry
          </button>
        </span>
      )}

      {unavailable && fallback === "corner" && (
        <span className="pointer-events-auto absolute bottom-1 right-1 z-30 inline-flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-md border border-white/[0.1] bg-[#111214] px-1.5 py-1 text-[10px] font-medium leading-none text-[#b5bac1] shadow">
          <UnavailableIcon className="h-3 w-3 shrink-0" />
          {unavailableLabel && <span className="truncate">Unavailable</span>}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              retry();
            }}
            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60"
            aria-label="Retry loading asset"
          >
            <RetryIcon className="h-3 w-3" />
            Retry
          </button>
        </span>
      )}
    </span>
  );
}

interface AssetThumbProps {
  src: string;
  alt?: string;
  fit?: "cover" | "contain";
  className?: string;
}

/** Tiny non-animated thumbnail with an inline fallback glyph. */
export function AssetThumb({ src, alt = "", fit = "cover", className }: AssetThumbProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <span className="flex h-full w-full items-center justify-center text-subtle">
        <UnavailableIcon className="h-4 w-4" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className={clsx(
        "h-full w-full select-none",
        fit === "cover" ? "object-cover" : "object-contain",
        className,
      )}
    />
  );
}
