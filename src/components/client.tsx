"use client";

import { useActionState, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ActionState } from "@/lib/forms";

export function Submit({ children, className = "btn btn-primary", pendingText }: { children: ReactNode; className?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

/** Form that calls a server action returning ActionState and shows its error / success message. */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  onSuccess,
  ...rest
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Called once after the action reports ok (client callers only). */
  onSuccess?: () => void;
} & Omit<ComponentProps<"form">, "action">) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
    if (state?.ok) onSuccess?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form ref={ref} action={formAction} className={className} {...rest}>
      {children}
      {state?.error && (
        <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      {state?.ok && state.message && (
        <p role="status" className="mt-3 rounded-lg border border-moss/30 bg-moss/10 px-3 py-2 text-sm text-moss">
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Submit button that asks for confirmation first. */
export function ConfirmButton({ children, message, className = "btn btn-danger btn-sm" }: { children: ReactNode; message: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

const LINKS: { href: string; label: string; icon: string; badge?: "pending" | "unread" }[] = [
  { href: "/", label: "Dashboard", icon: "🏠" },
  { href: "/calendar", label: "Room timeline", icon: "🗓" },
  { href: "/palace-calendar", label: "Palace calendar", icon: "🏰" },
  { href: "/requests", label: "Requests", icon: "📥", badge: "pending" },
  { href: "/stays", label: "Stays", icon: "🛏" },
  { href: "/people", label: "People", icon: "👥" },
  { href: "/library", label: "Game library", icon: "🎲" },
  { href: "/events", label: "Events", icon: "🎉" },
  { href: "/polls", label: "Polls", icon: "🗳" },
  { href: "/cleaning", label: "Cleaning", icon: "🧹" },
  { href: "/chores", label: "Chores", icon: "🛠" },
  { href: "/kitchen", label: "Kitchen", icon: "🍳" },
  { href: "/supplies", label: "Supplies", icon: "📦" },
  { href: "/rooms", label: "Rooms", icon: "🚪" },
  { href: "/availability", label: "Availability", icon: "✈️" },
  { href: "/house-guide", label: "House guide", icon: "📖" },
  { href: "/notifications", label: "Notifications", icon: "🔔", badge: "unread" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
];

export function Nav({ houseName, logout, userName, pending = 0, unread = 0 }: { houseName: string; logout: () => Promise<void>; userName?: string; pending?: number; unread?: number }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [prevPath, setPrevPath] = useState(pathname);
  if (prevPath !== pathname) {
    setPrevPath(pathname);
    setOpen(false);
  }
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const list = (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={active(l.href) ? "page" : undefined}
          className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
            active(l.href) ? "bg-brand text-white" : "text-[#e9dcc7] hover:bg-white/10"
          }`}
        >
          <span aria-hidden className="w-5 text-center">{l.icon}</span>
          {l.label}
          {l.badge && (l.badge === "pending" ? pending : unread) > 0 && (
            <span data-testid={`badge-${l.badge}`} className="ml-auto min-w-5 rounded-full bg-amber px-1.5 text-center text-xs font-bold leading-5 text-white">{l.badge === "pending" ? pending : unread}</span>
          )}
        </Link>
      ))}
    </nav>
  );
  return (
    <>
      <header className="sticky top-0 z-40 flex items-center justify-between bg-walnut px-4 py-2.5 text-[#f6ead4] md:hidden">
        <Link href="/" className="font-display text-lg font-semibold">🎲 {houseName}</Link>
        <button className="rounded-lg border border-white/25 px-3 py-1.5 text-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Menu"}
        </button>
        {open && (
          <div className="absolute left-0 right-0 top-full max-h-[80dvh] overflow-y-auto bg-walnut px-3 pb-4 pt-2 shadow-xl">
            {list}
            <form action={logout} className="mt-3 px-1">
              <button className="btn btn-sm w-full">Log out</button>
            </form>
          </div>
        )}
      </header>
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col bg-walnut p-4 md:flex">
        <Link href="/" className="mb-5 block font-display text-xl font-semibold text-[#f6ead4]">🎲 {houseName}</Link>
        <div className="flex-1 overflow-y-auto">{list}</div>
        {userName && <p className="mb-2 truncate px-1 text-xs text-[#cdbb9c]">Signed in as {userName}</p>}
        <form action={logout}>
          <button className="btn btn-sm w-full">Log out</button>
        </form>
      </aside>
    </>
  );
}

/** Fills game form fields from the BoardGameGeek lookup API route. */
export function BggLookup() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<
    { bggId: number; name: string; minPlayers?: number; maxPlayers?: number; playTimeMinutes?: number; imageUrl?: string; description?: string; complexity?: number; isExpansion?: boolean; baseBggIds?: number[]; bases?: { id: number; name: string }[]; year?: number; thumbnailUrl?: string; alsoKnownAs?: string }[]
  >([]);
  const [msg, setMsg] = useState("");
  async function search() {
    if (!q.trim()) return;
    setResults([]);
    setMsg("Searching BoardGameGeek… this can take a few seconds.");
    try {
      const res = await fetch(`/api/bgg?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Lookup failed");
      setResults(json.results);
      setMsg(json.results.length ? "" : "No matches.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Lookup failed");
    }
  }
  function fill(r: (typeof results)[number]) {
    const set = (name: string, v: string | number | undefined) => {
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
      if (el && v != null) el.value = String(v);
    };
    set("name", r.name);
    set("minPlayers", r.minPlayers);
    set("maxPlayers", r.maxPlayers);
    set("playTimeMinutes", r.playTimeMinutes);
    set("imageUrl", r.imageUrl);
    set("description", r.description);
    set("complexity", r.complexity);
    set("bggId", r.bggId);
    const exp = document.querySelector<HTMLInputElement>('input[name="isExpansion"]');
    if (exp) exp.checked = !!r.isExpansion;
    window.dispatchEvent(new CustomEvent("gp:bgg-pick", { detail: { isExpansion: !!r.isExpansion, baseBggIds: r.baseBggIds ?? [], bases: r.bases ?? [] } }));
    setResults([]);
  }
  return (
    <div className="rounded-lg border border-dashed border-line p-3">
      <label className="label">Find on BoardGameGeek</label>
      <div className="flex gap-2">
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Game title" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
        <button type="button" className="btn" onClick={() => void search()}>Search</button>
      </div>
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
      <p className="mt-1 text-xs text-muted">Tip: paste a BoardGameGeek link (or the number in it) for an exact match.</p>
      <ul className="mt-2 space-y-1" data-testid="bgg-results">
        {results.map((r) => (
          <li key={r.bggId}>
            <button type="button" className="btn flex w-full items-center justify-start gap-3 py-1.5 text-left" onClick={() => fill(r)} data-testid="bgg-result">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.thumbnailUrl ? <img src={r.thumbnailUrl} alt="" className="h-12 w-12 shrink-0 rounded object-cover" loading="lazy" /> : <span className="h-12 w-12 shrink-0 rounded bg-muted/15" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.name}{r.year ? <span className="font-normal text-muted"> ({r.year})</span> : null}</span>
                <span className="block text-xs text-muted">
                  {r.isExpansion ? <span className="mr-1 rounded bg-plum/15 px-1.5 font-semibold text-plum" data-testid="bgg-expansion-tag">Expansion</span> : <span className="mr-1 rounded bg-moss/15 px-1.5 font-semibold text-moss">Base game</span>}
                  {[r.minPlayers ? `${r.minPlayers}-${r.maxPlayers ?? r.minPlayers}p` : null, r.playTimeMinutes ? `${r.playTimeMinutes} min` : null].filter(Boolean).join(" · ")}
                  {r.alsoKnownAs ? <span className="block">Also known as: {r.alsoKnownAs}</span> : null}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
