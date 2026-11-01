"use client";

import { useEffect } from "react";
import { sendClientError } from "@/components/ClientErrorReporter";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    sendClientError(error.message || "Render error", error.stack);
  }, [error]);
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">We&apos;ve been told about it. Try again, and if it keeps happening let the hosts know.</p>
      <button onClick={reset} className="btn btn-primary mt-4">Try again</button>
    </main>
  );
}
