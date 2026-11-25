"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { appletsFor } from "@/lib/applets/registry";
import { AppSwitcher } from "./SplitButton";

interface L { href: string; label: string; icon: string; exact?: boolean; dot?: boolean }
const HOME: L = { href: "/welcome", label: "Home", icon: "🏠", exact: true };
const CAL: L = { href: "/welcome/calendar", label: "Calendar", icon: "🗓" };
const REQ: L = { href: "/request", label: "Request", icon: "➕" };
const STAYS: L = { href: "/my-stays", label: "My stays", icon: "🛏" };

function groupsFor(pollDot: boolean, points: boolean, admin: boolean, ask: boolean): { id: string; label: string; links: L[]; dot?: boolean }[] {
  return [
    { id: "events", label: "Events & polls", dot: pollDot, links: [{ href: "/welcome/events", label: "Events", icon: "🎉" }, { href: "/welcome/polls", label: "Polls", icon: "🗳", dot: pollDot }] },
    { id: "games", label: "Games", links: [{ href: "/shelf", label: "Game library", icon: "🎲" }, { href: "/shelf#requests", label: "My game requests", icon: "📨" }] },
    { id: "house", label: "The house", links: [{ href: "/guide", label: "House guide", icon: "📖" }, ...(ask ? [{ href: "/ask", label: "Ask the house", icon: "💬" }] : [])] },
    { id: "tools", label: "Tools", links: [{ href: "/tools", label: "All tools", icon: "🧰", exact: true }, ...appletsFor(admin ? "admin" : "visitor").map((a) => ({ href: a.route, label: a.name, icon: a.icon }))] },
    { id: "me", label: "Me", links: [{ href: "/profile", label: "Profile", icon: "🙂" }, { href: "/welcome/notifications", label: "Notifications", icon: "🔔" }, ...(points ? [{ href: "/profile#points", label: "Game Palace Points", icon: "⭐" }] : [])] },
  ];
}

function Dot() {
  return <span aria-label="open vote" data-testid="poll-dot" className="inline-block size-2 rounded-full bg-brand" />;
}

export function VisitorNav({ houseName, userName, unread, isAdmin, logout, pollDot = false, points = false, ask = false, adminExtra, tallyUrl = null }: { ask?: boolean; tallyUrl?: string | null; houseName: string; userName: string; unread: number; isAdmin: boolean; logout: () => Promise<void>; pollDot?: boolean; points?: boolean; adminExtra?: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [prev, setPrev] = useState(pathname);
  const bar = useRef<HTMLElement>(null);
  if (prev !== pathname) {
    setPrev(pathname);
    setOpen(false);
    setMenu(null);
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); setMenu(null); } };
    const onDown = (e: MouseEvent) => { if (bar.current && !bar.current.contains(e.target as Node)) setMenu(null); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, []);
  const active = (href: string, exact?: boolean) => { const h = href.split("#")[0]; return exact ? pathname === h : pathname === h || pathname.startsWith(h + "/"); };
  const groups = groupsFor(pollDot, points, isAdmin, ask);
  const moreActive = groups.some((g) => g.links.some((l) => active(l.href, l.exact)));
  return (
    <>
      <header className="sticky top-0 z-40 bg-walnut text-[#f6ead4]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5 min-[1400px]:max-w-6xl">
          <Link href="/welcome" className="font-display text-lg font-semibold">🎲 {houseName}</Link>
          <AppSwitcher href={tallyUrl} className="hidden w-52 shrink-0 lg:grid" />
          <nav aria-label="Main" ref={bar} className="hidden flex-1 items-center justify-center gap-0.5 lg:flex">
            {[HOME, CAL, REQ, STAYS].map((l) => (
              <Link key={l.href} href={l.href} aria-current={active(l.href, l.exact) ? "page" : undefined} className={`rounded-lg px-2.5 py-1.5 text-sm font-medium ${active(l.href, l.exact) ? "bg-brand text-white" : "hover:bg-white/10"}`}>{l.label}</Link>
            ))}
            {groups.filter((g) => g.id !== "me").map((g) => {
              const on = g.links.some((l) => active(l.href, l.exact));
              return (
                <div key={g.id} className="relative">
                  <button type="button" aria-expanded={menu === g.id} aria-haspopup="true" onClick={() => setMenu((m) => (m === g.id ? null : g.id))} className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-medium ${on ? "bg-brand text-white" : "hover:bg-white/10"}`}>
                    {g.label} <span aria-hidden className="text-[10px]">▾</span>{g.dot && <Dot />}
                  </button>
                  {menu === g.id && (
                    <ul className="absolute left-0 top-full z-50 mt-1 min-w-44 rounded-xl border border-line bg-card p-1 text-walnut shadow-xl">
                      {g.links.map((l) => <li key={l.href}><Link href={l.href} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-black/5"><span aria-hidden>{l.icon}</span>{l.label}{l.dot && <Dot />}</Link></li>)}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
          <div className="flex items-center gap-2 text-sm">
            {isAdmin && <Link href="/" className="rounded-full border border-white/30 px-3 py-1 text-xs font-semibold lg:hidden" data-testid="back-to-admin-pill">Back to admin</Link>}
            <Link href="/welcome/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} data-testid="bell" className="relative inline-flex size-10 items-center justify-center rounded-lg hover:bg-white/10">
              <span aria-hidden>🔔</span>
              {unread > 0 && <span data-testid="bell-count" className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold leading-5 text-white">{unread > 9 ? "9+" : unread}</span>}
            </Link>
            <div className="relative hidden lg:block">
              <button type="button" aria-expanded={menu === "me"} aria-haspopup="true" onClick={() => setMenu((m) => (m === "me" ? null : "me"))} className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-medium hover:bg-white/10">🙂 Me <span aria-hidden className="text-[10px]">▾</span></button>
              {menu === "me" && (
                <ul className="absolute right-0 top-full z-50 mt-1 min-w-48 rounded-xl border border-line bg-card p-1 text-walnut shadow-xl">
                  {groups.find((g) => g.id === "me")!.links.map((l) => <li key={l.href}><Link href={l.href} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-black/5"><span aria-hidden>{l.icon}</span>{l.label}</Link></li>)}
                  <li><form action={logout}><button className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5">Log out</button></form></li>
                </ul>
              )}
            </div>
          </div>
        </div>
      </header>
      {ask && !pathname.startsWith("/ask") && (
        <Link href="/ask" aria-label="Ask the house" data-testid="ask-fab" className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-30 inline-flex items-center gap-1.5 rounded-full bg-walnut px-4 py-2.5 text-sm font-semibold text-white shadow-lg lg:hidden"><span aria-hidden>💬</span> Ask</Link>
      )}
      {/* Phone: bottom bar with the request action in the middle */}
      <nav aria-label="Tabs" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto grid max-w-lg grid-cols-5 items-end">
          {[HOME, CAL, REQ, STAYS].map((t) => {
            const on = active(t.href, t.exact);
            const center = t === REQ;
            return (
              <li key={t.href} className={center ? "order-3" : undefined} style={{ order: t === HOME ? 1 : t === CAL ? 2 : t === REQ ? 3 : 4 }}>
                <Link href={t.href} aria-current={on ? "page" : undefined} data-testid={center ? "request-action" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${on ? "text-brand" : "text-muted"}`}>
                  {center ? <span aria-hidden className="-mt-5 flex size-12 items-center justify-center rounded-full bg-brand text-2xl leading-none text-white shadow-lg">+</span> : <span aria-hidden className="text-xl leading-none">{t.icon}</span>}
                  {t.label}
                </Link>
              </li>
            );
          })}
          <li style={{ order: 5 }}>
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`relative flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-xs font-medium ${moreActive ? "text-brand" : "text-muted"}`}>
              <span aria-hidden className="text-xl leading-none">☰</span>
              More
              {pollDot && !open && <span className="absolute right-[28%] top-2"><Dot /></span>}
            </button>
          </li>
        </ul>
      </nav>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div role="dialog" aria-label="More" className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-1"><p className="text-xs text-muted">Signed in as {userName}</p><button type="button" className="text-sm text-muted" onClick={() => setOpen(false)} aria-label="Close menu">Close</button></div>
            <AppSwitcher href={tallyUrl} tone="light" className="mb-3" />
            {groups.map((g) => (
              <section key={g.id} className="mb-3" aria-label={g.label}>
                <h2 className="mb-1 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{g.label}{g.dot && <Dot />}</h2>
                <ul className="grid grid-cols-2 gap-2">
                  {g.links.map((m) => (
                    <li key={m.href}><Link href={m.href} className="flex min-h-12 items-center gap-2 rounded-xl border border-line px-3 text-sm font-medium"><span aria-hidden>{m.icon}</span>{m.label}{m.dot && <Dot />}</Link></li>
                  ))}
                </ul>
              </section>
            ))}
            {isAdmin && adminExtra && <div className="mb-3 rounded-xl border border-line p-3 text-walnut">{adminExtra}</div>}
            {isAdmin && <Link href="/" className="mb-3 flex min-h-12 items-center gap-2 rounded-xl border border-line px-3 text-sm font-medium" data-testid="more-back-to-admin">⚙️ Back to admin</Link>}
            <form action={logout}><button className="btn w-full">Log out</button></form>
          </div>
        </div>
      )}
    </>
  );
}
