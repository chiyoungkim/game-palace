export function DevBanner() {
  return (
    <p role="note" data-testid="dev-banner" className="rounded-lg bg-amber/25 px-3 py-2 text-xs font-semibold text-[#6b4a00]">
      ⚠️ DEV LOGIN is on. Anyone who can reach this server can sign in as any user. Never enable this in production.
    </p>
  );
}
