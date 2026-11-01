"use client";

import { useEffect } from "react";
import { sendClientError } from "@/components/ClientErrorReporter";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    sendClientError(error.message || "Fatal render error", error.stack);
  }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "4rem 1rem" }}>
        <h1>Something went wrong</h1>
        <p>We&apos;ve been told about it.</p>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
