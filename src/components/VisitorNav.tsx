"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const TABS: { href: string; label: string; icon: string; exact?: boolean }[] = [
  { href: "/welcome", label: "Home", icon: "🏠", exact: true },
  { href: "/welcome/calendar", label: "Calendar", icon: "🗓" },
  { href: "/request", label: "Request", icon: "➕" },
  { href: "/my-stays", label: "My stays", icon: "🛏" },
];
const MORE: { href: string; label: string; icon: string; exact?: boolean }[] = [
  { href: "/welcome/events", label: "Events", icon: "🎉" },
  { href: "/welcome/polls", label: "Polls", icon: "🗳" },
  { href: "/shelf", label: "Game library", icon: "🎲" },
  { href: "/guide", label: "House guide", icon: "📖" },
  { href: "/profile", label: "Profile", icon: "🙂" },
  { href: "/notifications", label: "Notifications", icon: "🔔" },
];

export function VisitorNav({ houseName, userName, unread, isAdmin, logout }: { houseName: string; userName: string; unread: number; isAdmin: boolean; logout: () => Promise<void> }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [prev, setPrev] = useState(pathname);
  if (prev !== pathname) {
    setPrev(pathname);
    setOpen(false);
  }
  const active = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(href + "/"));
  const all = [...TABS, ...MORE];
  return (
    <>
      <header className="sticky top-0 z-40 bg-walnut text-[#f6ead4]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
          <Link href="/welcome" className="font-display text-lg font-semibold">🎲 {houseName}</Link>
          <nav aria-label="Main" className="hidden flex-1 items-center justify-center gap-1 lg:flex">
            {all.filter((l) => l.href !== "/notifications").map((l) => (
              <Link key={l.href} href={l.href} aria-current={active(l.href, l.exact) ? "page" : undefined} className={`rounded-lg px-2.5 py-1.5 text-sm font-medium ${active(l.href, l.exact) ? "bg-brand text-white" : "hover:bg-white/10"}`}>
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2 text-sm">
            <Link href="/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} data-testid="bell" className="relative inline-flex size-10 items-center justify-center rounded-lg hover:bg-white/10">
              <span aria-hidden>🔔</span>
              {unread > 0 && <span data-testid="bell-count" className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold leading-5 text-white">{unread > 9 ? "9+" : unread}</span>}
            </Link>
            {isAdmin && <Link href="/" className="btn btn-sm hidden sm:inline-flex">Admin</Link>}
            <form action={logout} className="hidden lg:block"><button className="btn btn-sm">Log out</button></form>
          </div>
        </div>
      </header>
      {/* Phone: bottom tab bar */}
      <nav aria-label="Tabs" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {TABS.map((t) => (
            <li key={t.href}>
              <Link href={t.href} aria-current={active(t.href, t.exact) ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${active(t.href, t.exact) ? "text-brand" : "text-muted"}`}>
                <span aria-hidden className="text-xl leading-none">{t.icon}</span>
                {t.label}
              </Link>
            </li>
          ))}
          <li>
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-xs font-medium ${MORE.some((m) => active(m.href)) ? "text-brand" : "text-muted"}`}>
              <span aria-hidden className="text-xl leading-none">☰</span>
              More
            </button>
          </li>
        </ul>
      </nav>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div role="menu" className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 px-1 text-xs text-muted">Signed in as {userName}</p>
            <ul className="grid grid-cols-2 gap-2">
              {MORE.map((m) => (
                <li key={m.href}>
                  <Link href={m.href} className="flex min-h-12 items-center gap-2 rounded-xl border border-line px-3 text-sm font-medium">
                    <span aria-hidden>{m.icon}</span>
                    {m.label}
                  </Link>
                </li>
              ))}
              {isAdmin && <li><Link href="/" className="flex min-h-12 items-center gap-2 rounded-xl border border-line px-3 text-sm font-medium">⚙️ Admin</Link></li>}
            </ul>
            <form action={logout} className="mt-3"><button className="btn w-full">Log out</button></form>
          </div>
        </div>
      )}
    </>
  );
}
