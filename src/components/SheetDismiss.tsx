"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Dismiss behaviour for the game detail sheet. On phones the sheet closes when the user taps anywhere outside it
 * (the tap still reaches whatever they tapped, so the menu opens normally), on Escape, on the close button, or by swiping
 * the handle down. The Android/browser back button closes it too, because opening a game is a normal navigation
 * (`?game=`) and switching games replaces that entry instead of stacking more. Nothing here locks page scroll.
 */
export function SheetDismiss({ closeHref }: { closeHref: string }) {
  const router = useRouter();
  const start = useRef<number | null>(null);
  useEffect(() => {
    const close = () => router.replace(closeHref, { scroll: false });
    const mobile = () => window.matchMedia("(max-width: 1023px)").matches;
    const onClick = (e: MouseEvent) => {
      if (!mobile()) return;
      const t = e.target as Element | null;
      if (!t || t.closest("[data-testid=game-panel]") || t.closest("a[data-game]")) return;
      close(); // not stopped: the tapped menu / nav / link still does its thing
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [router, closeHref]);
  return (
    <>
      <div
        className="mx-auto -mt-1 mb-2 flex h-6 w-full touch-none items-center justify-center lg:hidden"
        data-testid="sheet-handle"
        onTouchStart={(e) => { start.current = e.touches[0].clientY; }}
        onTouchEnd={(e) => {
          if (start.current != null && e.changedTouches[0].clientY - start.current > 50) router.replace(closeHref, { scroll: false });
          start.current = null;
        }}
        onPointerDown={(e) => { if (e.pointerType !== "touch") start.current = e.clientY; }}
        onPointerUp={(e) => {
          if (e.pointerType !== "touch" && start.current != null && e.clientY - start.current > 50) router.replace(closeHref, { scroll: false });
          start.current = null;
        }}
      >
        <span className="h-1.5 w-12 rounded-full bg-line" aria-hidden="true" />
      </div>
      <button type="button" className="btn btn-sm absolute right-2 top-2 lg:hidden" aria-label="Close details" data-testid="sheet-close" onClick={() => router.replace(closeHref, { scroll: false })}>✕</button>
    </>
  );
}
