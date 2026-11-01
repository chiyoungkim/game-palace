"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Wide screens: if the timeline has room for more weeks, ask for them once (adds ?days=). Narrow screens keep scrolling. */
export function FitDays({ label, col, current, max = 70 }: { label: number; col: number; current: number; max?: number }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  useEffect(() => {
    if (sp.get("days")) return;
    const card = document.querySelector("[data-testid=timeline]");
    const avail = (card?.parentElement?.clientWidth ?? 0) - label - 4;
    const days = Math.min(max, Math.max(28, Math.floor(avail / col)));
    if (days > current) {
      const next = new URLSearchParams(sp.toString());
      next.set("days", String(days));
      router.replace(`${path}?${next}`, { scroll: false });
    }
  }, [sp, label, col, current, max, path, router]);
  return null;
}
