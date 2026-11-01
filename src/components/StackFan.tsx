"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";

const IDEAL = 0.6; // each expansion overlaps the previous by 40% of the box width
const MIN = 0.2; // never squeeze the visible strip below 20% of the box

/**
 * Wrapper for a game box with expansions. The fan-out itself is pure CSS (see globals.css); this only measures how
 * much room the shelf leaves beside the box and sets the direction (right by default, left when the right side is too
 * tight) and the spacing (overlap is compressed when there are many expansions).
 */
export function StackFan({ n, selected, count, children }: { n: number; selected: boolean; count: number; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    const wrap = el?.closest(".shelf-wrap");
    if (!el || !wrap) return;
    const r = el.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    const W = r.width;
    const pad = 8;
    const right = (w.right - pad - r.right) / n;
    const left = (r.left - (w.left + pad)) / n;
    let dir = 1;
    let step = W * IDEAL;
    if (right >= W * IDEAL) dir = 1;
    else if (left >= W * IDEAL) dir = -1;
    else {
      dir = right >= left ? 1 : -1;
      step = Math.max(W * MIN, Math.max(right, left));
    }
    el.style.setProperty("--dir", String(dir));
    el.style.setProperty("--step", `${Math.round(step)}px`);
    el.style.setProperty("--strip", `${Math.max(14, Math.round(step) - 8)}px`);
    el.dataset.dir = String(dir);
    if (step >= W * 0.45) el.setAttribute("data-wide", "");
    else el.removeAttribute("data-wide");
  }, [n]);
  useEffect(() => {
    measure();
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measure]);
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
    <span ref={ref} className="shelf-stack" data-testid="stack" data-dir="1" data-expansions={count} data-selected={selected ? "" : undefined} style={{ ["--n" as string]: n }} onPointerEnter={measure} onFocus={measure}>
      {children}
    </span>
  );
}
