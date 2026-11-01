"use client";

import { useEffect } from "react";

/** Sends one small, capped report per error to /api/client-error (signed-in users only; the server scrubs it). */
export function sendClientError(message: string, stack?: string | null) {
  try {
    const body = JSON.stringify({ message: String(message).slice(0, 500), stack: stack ? String(stack).slice(0, 2500) : undefined, route: location.pathname });
    void fetch("/api/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}

export function ClientErrorReporter() {
  useEffect(() => {
    const seen = new Set<string>();
    const once = (m: string, s?: string | null) => {
      if (seen.size > 5 || seen.has(m)) return;
      seen.add(m);
      sendClientError(m, s);
    };
    const onError = (e: ErrorEvent) => once(e.message || "Script error", e.error?.stack);
    const onRejection = (e: PromiseRejectionEvent) => once(e.reason?.message ?? String(e.reason ?? "Unhandled rejection"), e.reason?.stack);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
