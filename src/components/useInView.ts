"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

interface UseInViewOptions {
  /** Called with the observed element's ref. Defaults to "160px 0px". */
  rootMargin?: string;
  /** Keep the element active forever once it has entered the viewport. */
  once?: boolean;
  /** Skip auto-play for visitors who asked for reduced motion. */
  respectReducedMotion?: boolean;
}

/**
 * Tracks whether an element is near/in the viewport. Used to auto-play
 * collectible animations while they are on screen and stop them once they
 * scroll away, without mounting every animation up front.
 */
export function useInView<T extends Element>(
  options: UseInViewOptions = {},
): { ref: RefObject<T | null>; inView: boolean } {
  const {
    rootMargin = "160px 0px",
    once = false,
    respectReducedMotion = true,
  } = options;
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    if (
      respectReducedMotion &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setInView(false);
      return;
    }

    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setInView(false);
          }
        }
      },
      { rootMargin, threshold: 0.01 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin, once, respectReducedMotion]);

  return { ref, inView };
}
