/** "Split this in Tally": a plain link that opens Tally in a new tab. Renders nothing when there is no link (not configured, or this person may not use it). */
export function SplitButton({ href, className = "btn btn-sm", label = "Split this in Tally" }: { href: string | null | undefined; className?: string; label?: string }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} data-testid="split-in-tally">
      {label} <span aria-hidden>↗</span>
    </a>
  );
}

/** Small "Game Palace ⇄ Tally" switcher for the navigation. */
export function AppSwitcher({ href, tone = "dark", className = "" }: { href: string | null | undefined; tone?: "dark" | "light"; className?: string }) {
  if (!href) return null;
  return (
    <div role="group" aria-label="Switch app" className={`grid grid-cols-2 rounded-lg border p-0.5 text-center text-xs font-semibold ${tone === "dark" ? "border-white/25" : "border-line"} ${className}`} data-testid="app-switcher">
      <span aria-current="true" className={`rounded-md py-1.5 ${tone === "dark" ? "bg-white/20 text-white" : "bg-brand text-white"}`}>Game Palace</span>
      <a href={href} target="_blank" rel="noopener noreferrer" className={`rounded-md py-1.5 ${tone === "dark" ? "text-[#e9dcc7] hover:bg-white/10" : "text-walnut hover:bg-black/5"}`} data-testid="to-tally">Tally <span aria-hidden>↗</span></a>
    </div>
  );
}
