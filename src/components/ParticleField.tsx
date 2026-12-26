"use client";

import { useEffect, useRef } from "react";
import clsx from "clsx";

interface ParticleFieldProps {
  className?: string;
  /** Upper bound on particle count; density is also scaled to canvas area. */
  maxParticles?: number;
  /** Optional RGB triplet override for the gold dust tint. */
  tint?: string;
}

type MoteKind = "dust" | "star" | "confetti";

interface Mote {
  kind: MoteKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
  speed: number;
  rot: number;
  vr: number;
  color: string;
}

const NYE_PALETTE = [
  "242, 198, 109", // champagne gold
  "255, 225, 166", // pale gold
  "255, 244, 222", // warm ivory
  "240, 170, 186", // rose gold
];

/**
 * New-Year particle layer: soft champagne dust, twinkling four-point stars and
 * a few slowly falling confetti flecks across the whole viewport. Pauses when
 * the tab is hidden and draws one static frame for reduced-motion visitors.
 */
export function ParticleField({
  className,
  maxParticles = 88,
  tint,
}: ParticleFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let raf = 0;
    let pageVisible = document.visibilityState !== "hidden";
    let lastFrame = performance.now();
    let motes: Mote[] = [];
    const pointer = { x: -9999, y: -9999, active: false };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const palette = tint
      ? [tint, ...NYE_PALETTE.slice(1)]
      : NYE_PALETTE;

    const pick = () => palette[Math.floor(Math.random() * palette.length)]!;

    const buildMotes = () => {
      const target = Math.round(
        Math.min(maxParticles, Math.max(26, (width * height) / 13500)),
      );
      motes = Array.from({ length: target }, (_, index) => {
        const roll = Math.random();
        const kind: MoteKind =
          roll < 0.14 ? "star" : roll < 0.24 ? "confetti" : "dust";

        if (kind === "star") {
          return {
            kind,
            x: Math.random() * width,
            y: Math.random() * height,
            vx: 0,
            vy: 0,
            radius: 3.4 + Math.random() * 4.8,
            alpha: 0.35 + Math.random() * 0.5,
            phase: Math.random() * Math.PI * 2,
            speed: 0.5 + Math.random() * 1.1,
            rot: 0,
            vr: 0,
            color: Math.random() < 0.7 ? palette[0]! : palette[2]!,
          };
        }

        if (kind === "confetti") {
          return {
            kind,
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.16,
            vy: 0.22 + Math.random() * 0.34,
            radius: 1.7 + Math.random() * 1.9,
            alpha: 0.36 + Math.random() * 0.42,
            phase: Math.random() * Math.PI * 2,
            speed: 0.5 + Math.random() * 0.9,
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.02,
            color: Math.random() < 0.72 ? pick() : "240, 170, 186",
          };
        }

        return {
          kind,
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.14,
          vy: -(0.05 + Math.random() * 0.2),
          radius: 0.9 + Math.random() * 1.9,
          alpha: 0.22 + Math.random() * 0.45,
          phase: Math.random() * Math.PI * 2,
          speed: 0.35 + Math.random() * 0.8,
          rot: 0,
          vr: 0,
          color: index % 5 === 0 ? palette[3]! : pick(),
        };
      });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildMotes();
      if (reduced) draw(performance.now(), 0);
    };

    const drawStar = (
      x: number,
      y: number,
      size: number,
      color: string,
      alpha: number,
    ) => {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, size * 2.6);
      halo.addColorStop(0, `rgba(${color}, ${alpha * 0.6})`);
      halo.addColorStop(1, `rgba(${color}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, y, size * 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = `rgba(${color}, ${Math.min(1, alpha * 1.5)})`;
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(0.12 * size, -0.12 * size, size, 0);
      ctx.quadraticCurveTo(0.12 * size, 0.12 * size, 0, size);
      ctx.quadraticCurveTo(-0.12 * size, 0.12 * size, -size, 0);
      ctx.quadraticCurveTo(-0.12 * size, -0.12 * size, 0, -size);
      ctx.fill();
      ctx.restore();
    };

    const draw = (time: number, dt: number) => {
      ctx.clearRect(0, 0, width, height);

      for (const mote of motes) {
        if (dt > 0) {
          if (mote.kind === "confetti") {
            mote.x += (mote.vx + Math.sin(time * 0.0004 + mote.phase) * 0.18) * dt;
            mote.y += mote.vy * dt;
            mote.rot += mote.vr * dt;
          } else if (mote.kind === "dust") {
            mote.x += (mote.vx + Math.sin(time * 0.0003 + mote.phase) * 0.08) * dt;
            mote.y += mote.vy * dt;
          }

          if (pointer.active && mote.kind !== "star") {
            const dx = mote.x - pointer.x;
            const dy = mote.y - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > 0.01 && distSq < 120 * 120) {
              const dist = Math.sqrt(distSq);
              const push = (1 - dist / 120) * 0.75;
              mote.x += (dx / dist) * push;
              mote.y += (dy / dist) * push;
            }
          }

          if (mote.y > height + 16) {
            mote.y = -16;
            mote.x = Math.random() * width;
          }
          if (mote.y < -16) {
            mote.y = height + 16;
            mote.x = Math.random() * width;
          }
          if (mote.x < -16) mote.x = width + 16;
          if (mote.x > width + 16) mote.x = -16;
        }

        const twinkle =
          0.55 + 0.45 * Math.sin(time * 0.001 * mote.speed + mote.phase);

        if (mote.kind === "star") {
          drawStar(
            mote.x,
            mote.y,
            mote.radius * (0.72 + twinkle * 0.55),
            mote.color,
            mote.alpha * twinkle,
          );
          continue;
        }

        if (mote.kind === "confetti") {
          ctx.save();
          ctx.translate(mote.x, mote.y);
          ctx.rotate(mote.rot + Math.sin(time * 0.0007 + mote.phase) * 0.6);
          ctx.fillStyle = `rgba(${mote.color}, ${mote.alpha * (0.55 + twinkle * 0.45)})`;
          const w = mote.radius * 2.7;
          const h = mote.radius * 1.05;
          ctx.beginPath();
          ctx.roundRect(-w / 2, -h / 2, w, h, h / 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        const alpha = mote.alpha * twinkle;
        const glowRadius = mote.radius * 4.4;
        const halo = ctx.createRadialGradient(
          mote.x,
          mote.y,
          0,
          mote.x,
          mote.y,
          glowRadius,
        );
        halo.addColorStop(0, `rgba(${mote.color}, ${alpha * 0.55})`);
        halo.addColorStop(1, `rgba(${mote.color}, 0)`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${mote.color}, ${Math.min(1, alpha * 1.25)})`;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const tick = (time: number) => {
      const dt = Math.min(2.4, (time - lastFrame) / 16.666);
      lastFrame = time;
      draw(time, dt);
      if (pageVisible && !reduced) {
        raf = requestAnimationFrame(tick);
      }
    };

    const start = () => {
      cancelAnimationFrame(raf);
      if (reduced) {
        draw(performance.now(), 0);
        return;
      }
      if (!pageVisible) return;
      lastFrame = performance.now();
      raf = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active =
        pointer.x >= 0 &&
        pointer.y >= 0 &&
        pointer.x <= rect.width &&
        pointer.y <= rect.height;
    };
    const onPointerLeave = () => {
      pointer.active = false;
    };
    const onVisibility = () => {
      pageVisible = document.visibilityState !== "hidden";
      start();
    };

    resize();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => resize())
        : null;
    resizeObserver?.observe(canvas);

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);
    start();

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [maxParticles, tint]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={clsx("pointer-events-none absolute inset-0 h-full w-full", className)}
    />
  );
}
