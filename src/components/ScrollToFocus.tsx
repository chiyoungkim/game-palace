"use client";

import { useEffect } from "react";

/** Scrolls the element with this id into view once (used by notification deep links such as /requests?id=stay-12). */
export function ScrollToFocus({ id }: { id: string }) {
  useEffect(() => {
    if (!id) return;
    document.getElementById(id)?.scrollIntoView({ block: "center" });
  }, [id]);
  return null;
}
