"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type ChartStatus = "ready" | "loading" | "empty" | "error";

export const DAY_MS = 86_400_000;
export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
export const TRACK = "var(--heatmap-track)";
export const seriesVarsClassName = "spectrum-series-vars";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatCount(value: number, decimals = 0) {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(decimals)}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${(value / 1_000).toFixed(decimals)}k`;
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * Mix the series hue toward the empty track color based on normalized intensity (0..1).
 */
export function intensityColor(t: number, hue: string) {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= 0) return TRACK;
  const pct = Math.round(28 + clamped * 72);
  return `color-mix(in srgb, ${hue} ${pct}%, var(--heatmap-track))`;
}

export function Keyframes() {
  return (
    <style>{`
      @keyframes spectrum-mc-fade {
        from { opacity: 0; transform: scale(0.92); }
        to { opacity: 1; transform: scale(1); }
      }
      @keyframes spectrum-mc-pulse {
        0%, 100% { opacity: 0.45; }
        50% { opacity: 0.85; }
      }
    `}</style>
  );
}

export function Stat({
  ready,
  children,
}: {
  ready: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      className="transition-opacity duration-200"
      style={{ opacity: ready ? 1 : 0.45 }}
    >
      {children}
    </span>
  );
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  return reduced;
}

export function useElementWidth<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null);
  const [width, setWidth] = React.useState(0);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, width] as const;
}

export function ChartState({
  status,
  height,
  variant = "grid",
  empty,
  onRetry,
  children,
}: {
  status: ChartStatus;
  height: number;
  variant?: "grid" | "chart";
  empty?: { title: string; description: string };
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  if (status === "loading") {
    return (
      <div
        className={cn(
          "flex w-full items-center justify-center rounded-md border",
          variant === "grid" ? "gap-1.5" : "",
        )}
        style={{
          minHeight: Math.max(96, height),
          borderColor: "var(--line)",
          background: "var(--surface)",
          animation: "spectrum-mc-pulse 1.5s ease-in-out infinite",
        }}
        role="status"
        aria-label="Loading chart data"
      >
        <span className="font-mono text-[11px] tracking-widest uppercase" style={{ color: "var(--muted)" }}>
          Syncing GitHub activity…
        </span>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div
        className="flex w-full flex-col items-center justify-center gap-3 rounded-md border px-4 text-center"
        style={{
          minHeight: Math.max(96, height),
          borderColor: "var(--line)",
          background: "var(--surface)",
        }}
        role="alert"
      >
        <p className="font-mono text-[12px]" style={{ color: "var(--ink)" }}>
          Could not load activity data.
        </p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full border px-3.5 py-1.5 font-mono text-[10px] tracking-[0.14em] uppercase transition-colors cursor-pointer"
            style={{
              borderColor: "var(--line-strong)",
              color: "var(--ink)",
              background: "transparent",
            }}
          >
            Retry
          </button>
        ) : null}
      </div>
    );
  }

  if (status === "empty") {
    return (
      <div
        className="flex w-full flex-col items-center justify-center gap-1 rounded-md border px-4 text-center"
        style={{
          minHeight: Math.max(96, height),
          borderColor: "var(--line)",
          background: "var(--surface)",
        }}
      >
        <p className="font-mono text-[12px]" style={{ color: "var(--ink)" }}>
          {empty?.title ?? "No activity yet"}
        </p>
        <p className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
          {empty?.description ?? "Events will appear here once recorded."}
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
