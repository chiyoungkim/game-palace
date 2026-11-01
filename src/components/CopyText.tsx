"use client";

import { useState } from "react";

export function CopyText({ text, label = "Copy as text" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-sm" data-testid="copy-text" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); } catch { window.prompt("Copy this list:", text); }
    }}>{done ? "Copied!" : label}</button>
  );
}
