"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AdminBell, type BellItem } from "./AdminBell";
import { appletsFor } from "@/lib/applets/registry";
import { AppSwitcher } from "./SplitButton";

type Badge = "pending" | "unread";
interface NavLink { href: string; label: string; icon: string; badge?: Badge; also?: string[]; exact?: boolean }
interface NavGroup { id: string; label: string; links: NavLink[] }

/** Top, ungrouped. */
export const TOP_LINKS: NavLink[] = [
  { href: "/", label: "Dashboard", icon: "🏠" },
  { href: "/requests", label: "Requests", icon: "📥", badge: "pending" },
  { href: "/notifications", label: "Notifications", icon: "🔔", badge: "unread" },
];
export const GROUPS: NavGroup[] = [
  { id: "guests", label: "Guests & stays", links: [
    { href: "/calendar", label: "Room timeline", icon: "🗓" },
    { href: "/stays", label: "Stays", icon: "🛏" },
    { href: "/people", label: "People", icon: "👥" },
    { href: "/rooms", label: "Rooms", icon: "🚪" },
    { href: "/availability", label: "Availability", icon: "✈️" },
  ] },
  { id: "calendar", label: "Calendar & events", links: [
    { href: "/palace-calendar", label: "Palace calendar", icon: "🏰" },
    { href: "/events", label: "Events", icon: "🎉" },
    { href: "/polls", label: "Polls", icon: "🗳" },
  ] },
  { id: "house", label: "House", links: [
    { href: "/chores", label: "Chores", icon: "🛠", also: ["/cleaning"] },
    { href: "/kitchen", label: "Kitchen", icon: "🍳" },
    { href: "/supplies", label: "Supplies", icon: "📦" },
    { href: "/house-guide", label: "House guide", icon: "📖" },
    { href: "/brain", label: "Brain", icon: "🧠" },
    { href: "/ask", label: "Ask the house", icon: "💬" },
  ] },
  { id: "games", label: "Games", links: [{ href: "/library", label: "Game library", icon: "🎲" }] },
  { id: "tools", label: "Tools", links: [{ href: "/tools", label: "All tools", icon: "🧰", exact: true }, ...appletsFor("admin").map((a) => ({ href: a.route, label: a.name, icon: a.icon }))] },
];
export const BOTTOM_LINKS: NavLink[] = [{ href: "/settings", label: "Settings", icon: "⚙️" }];

const STORE = "gp-nav-groups";

export function Nav({ houseName, logout, userName, pending = 0, unread = 0, recent = [], tallyUrl = null }: { houseName: string; logout: () => Promise<void>; userName?: string; pending?: number; unread?: number; recent?: BellItem[]; tallyUrl?: string | null }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [prevPath, setPrevPath] = useState(pathname);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  if (prevPath !== pathname) {
    setPrevPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (raw) setClosed(JSON.parse(raw));
    } catch { /* storage unavailable: everything stays open */ }
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const active = (l: NavLink) => [l.href, ...(l.also ?? [])].some((h) => (h === "/" || l.exact ? pathname === h : pathname === h || pathname.startsWith(h + "/")));
  const count = (b?: Badge) => (b === "pending" ? pending : b === "unread" ? unread : 0);
  const toggle = (id: string) => {
    setClosed((c) => {
      const next = { ...c, [id]: !c[id] };
      try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const Item = ({ l }: { l: NavLink }) => (
    <Link href={l.href} aria-current={active(l) ? "page" : undefined} className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${active(l) ? "bg-brand text-white" : "text-[#e9dcc7] hover:bg-white/10"}`}>
      <span aria-hidden className="w-5 text-center">{l.icon}</span>
      {l.label}
      {l.badge && count(l.badge) > 0 && <span data-testid={`badge-${l.badge}`} className="ml-auto min-w-5 rounded-full bg-amber px-1.5 text-center text-xs font-bold leading-5 text-white">{count(l.badge)}</span>}
    </Link>
  );
  const list = (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      <AppSwitcher href={tallyUrl} className="mb-2 md:hidden" />
      <div role="group" aria-label="View" className="mb-2 grid grid-cols-2 rounded-lg border border-white/25 p-0.5 text-center text-xs font-semibold" data-testid="view-switch">
        <span aria-current="true" className="rounded-md bg-white/20 py-1.5 text-white">Admin</span>
        <Link href="/welcome" className="rounded-md py-1.5 text-[#e9dcc7] hover:bg-white/10" data-testid="to-guest-view">Guest view</Link>
      </div>
      {TOP_LINKS.map((l) => <Item key={l.href} l={l} />)}
      {GROUPS.map((g) => {
        const hasActive = g.links.some(active);
        const isOpen = hasActive || !closed[g.id];
        const bubble = g.links.reduce((n, l) => n + count(l.badge), 0);
        return (
          <div key={g.id} className="mt-2" data-testid={`nav-group-${g.id}`} data-open={isOpen}>
            <button type="button" aria-expanded={isOpen} aria-controls={`nav-${g.id}`} onClick={() => toggle(g.id)} className="flex w-full items-center gap-1.5 rounded px-3 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-[#cdbb9c] hover:text-white">
              <span aria-hidden className={`inline-block transition-transform ${isOpen ? "rotate-90" : ""}`}>▸</span>
              {g.label}
              {!isOpen && bubble > 0 && <span className="ml-auto min-w-5 rounded-full bg-amber px-1.5 text-center text-xs font-bold leading-5 text-white">{bubble}</span>}
            </button>
            {isOpen && <div id={`nav-${g.id}`} className="flex flex-col gap-0.5">{g.links.map((l) => <Item key={l.href} l={l} />)}</div>}
          </div>
        );
      })}
      <div className="mt-2 border-t border-white/10 pt-2">{BOTTOM_LINKS.map((l) => <Item key={l.href} l={l} />)}</div>
    </nav>
  );
  const topBubble = pending + unread;
  return (
    <>
      <header className="sticky top-0 z-40 flex items-center justify-between bg-walnut px-4 py-2.5 text-[#f6ead4] md:hidden">
        <Link href="/" className="min-w-0 truncate font-display text-base font-semibold">🎲 {houseName}</Link>
        <div className="flex items-center gap-2">
          <AdminBell unread={unread} items={recent} variant="sheet" />
          <Link href="/welcome" className="whitespace-nowrap rounded-full border border-white/25 px-3 py-1.5 text-xs font-semibold" data-testid="to-guest-pill">Guest view</Link>
          <button className="relative rounded-lg border border-white/25 px-3 py-1.5 text-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Close" : "Menu"}
            {!open && topBubble > 0 && <span className="absolute -right-1 -top-1 size-3 rounded-full bg-amber" aria-hidden />}
          </button>
        </div>
        {open && (
          <div className="absolute left-0 right-0 top-full max-h-[80dvh] overflow-y-auto bg-walnut px-3 pb-4 pt-2 shadow-xl">
            {list}
            <form action={logout} className="mt-3 px-1">
              <button className="btn btn-sm w-full">Log out</button>
            </form>
          </div>
        )}
      </header>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col bg-walnut p-4 md:flex">
        <div className="mb-4 flex items-center justify-between gap-2">
          <Link href="/" className="block font-display text-xl font-semibold text-[#f6ead4]">🎲 {houseName}</Link>
          <AdminBell unread={unread} items={recent} variant="popover" />
        </div>
        <AppSwitcher href={tallyUrl} className="mb-3" />
        <div className="flex-1 overflow-y-auto">{list}</div>
        {userName && <p className="mb-2 mt-2 truncate px-1 text-xs text-[#cdbb9c]">Signed in as {userName}</p>}
        <form action={logout}>
          <button className="btn btn-sm w-full">Log out</button>
        </form>
      </aside>
    </>
  );
}
