"use client";

import { useEffect, useState } from "react";

/** Small "+10 GPP" pop shown after Done. Fired with window.dispatchEvent(new CustomEvent("gp:gpp", { detail: { points: 10 } })). */
export function GppToast() {
  const [pts, setPts] = useState<{ n: number; k: number } | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const n = Number((e as CustomEvent<{ points: number }>).detail?.points);
      if (!n) return;
      setPts({ n, k: Date.now() });
      clearTimeout(t);
      t = setTimeout(() => setPts(null), 2200);
    };
    window.addEventListener("gp:gpp", on);
    return () => { window.removeEventListener("gp:gpp", on); clearTimeout(t); };
  }, []);
  if (!pts) return null;
  return (
    <div key={pts.k} role="status" aria-live="polite" data-testid="gpp-toast" className="gpp-pop pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-walnut px-4 py-2 text-sm font-semibold text-white shadow-lg">
      +{pts.n} GPP
    </div>
  );
}
