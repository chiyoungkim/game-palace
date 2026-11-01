"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";

/**
 * Wrapper for a game box with expansions. The fan-out itself is pure CSS (see globals.css); this only measures how far
 * the fan would stick out of the shelf and sets --shift so items at the shelf edges fan inward instead.
 */
export function StackFan({ n, selected, count, children }: { n: number; selected: boolean; count: number; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    const wrap = el?.closest(".shelf-wrap");
    if (!el || !wrap) return;
    const r = el.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    const half = r.width * 0.95 + 16; // how far the fan reaches from the box centre
    const cx = r.left + r.width / 2;
    const over = Math.max(0, w.left + 6 - (cx - half)) - Math.max(0, cx + half - (w.right - 6));
    el.style.setProperty("--shift", `${Math.round(over)}px`);
  }, []);
  useEffect(() => {
    if (!selected) return;
    measure();
    // phones: the detail sheet covers the lower half, so bring the fanned stack into the visible upper part
    const el = ref.current;
    if (el && window.matchMedia("(max-width: 1023px)").matches) {
      const top = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.22;
      window.scrollTo({ top: Math.max(0, top), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  }, [selected, measure]);
  return (
    <span ref={ref} className="shelf-stack" data-testid="stack" data-expansions={count} data-selected={selected ? "" : undefined} style={{ ["--n" as string]: Math.min(n, 5) }} onPointerEnter={measure} onFocus={measure}>
      {children}
    </span>
  );
}
