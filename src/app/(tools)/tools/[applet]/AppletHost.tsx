"use client";

import dynamic from "next/dynamic";

const LOADERS: Record<string, React.ComponentType> = {
  "token-tracker": dynamic(() => import("@/applets/token-tracker/TokenTracker"), { ssr: false, loading: () => <p className="py-16 text-center text-sm text-muted">Loading…</p> }),
};

/** Maps an applet id to its (client-only) component. New applets register here and in lib/applets/registry.ts. */
export function AppletHost({ appletId }: { appletId: string }) {
  const Applet = LOADERS[appletId];
  return Applet ? <Applet /> : <p className="text-sm text-muted">This tool isn&apos;t available.</p>;
}
