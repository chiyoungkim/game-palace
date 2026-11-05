"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { markAllNotificationsRead } from "@/app/actions/portal";

export interface BellItem { id: number; title: string; body: string | null; href: string | null; when: string; unread: boolean }

/** Admin bell with an unread badge. Desktop: a popover under the sidebar bell. Phone: a bottom sheet from the top bar. */
export function AdminBell({ unread, items, variant }: { unread: number; items: BellItem[]; variant: "popover" | "sheet" }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [prevPath, setPrevPath] = useState(pathname);
  if (prevPath !== pathname) {
    setPrevPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const tid = variant === "popover" ? "admin-bell" : "admin-bell-phone";
  const panel = (
    <div role="dialog" aria-label="Latest notifications" data-testid={`${tid}-panel`}
      className={variant === "popover"
        ? "absolute left-0 top-full z-50 mt-2 w-80 rounded-xl border border-line bg-card text-walnut shadow-xl"
        : "fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-hidden rounded-t-2xl border-t border-line bg-card pb-[env(safe-area-inset-bottom)] text-walnut shadow-2xl"}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <p className="text-sm font-semibold">Notifications</p>
        {unread > 0 && (
          <form action={markAllNotificationsRead} onSubmit={() => setOpen(false)}><button className="btn btn-sm" data-testid="bell-mark-all">Mark all read</button></form>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted">You&apos;re all caught up.</p>
      ) : (
        <ul className="max-h-[55dvh] divide-y divide-line overflow-y-auto" data-testid="bell-list">
          {items.map((n) => {
            const inner = (
              <>
                <p className={`text-sm ${n.unread ? "font-semibold" : "text-muted"}`}>{n.unread && <span aria-label="unread" className="mr-1.5 inline-block size-2 rounded-full bg-brand align-middle" />}{n.title}</p>
                <p className="text-xs text-muted">{n.when}</p>
              </>
            );
            return (
              <li key={n.id} data-testid="bell-item" data-unread={n.unread ? "1" : "0"}>
                {n.href ? <Link href={n.href} className="block px-3 py-2 hover:bg-black/5">{inner}</Link> : <div className="px-3 py-2">{inner}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="border-t border-line px-3 py-2 text-center">
        <Link href="/notifications" className="link text-sm" data-testid="bell-see-all">See all</Link>
      </div>
    </div>
  );
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="dialog" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} data-testid={tid} onClick={() => setOpen((o) => !o)}
        className="relative inline-flex size-9 items-center justify-center rounded-lg border border-white/25 text-[#f6ead4] hover:bg-white/10">
        <span aria-hidden>🔔</span>
        {unread > 0 && <span data-testid={`${tid}-count`} className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-amber px-1 text-center text-xs font-bold leading-5 text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close notifications" tabIndex={-1} onClick={() => setOpen(false)} className={`fixed inset-0 z-40 cursor-default ${variant === "sheet" ? "bg-black/40" : ""}`} />
          {panel}
        </>
      )}
    </div>
  );
}
