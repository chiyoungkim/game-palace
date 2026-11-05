import Link from "next/link";
import { redirect } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead } from "@/app/actions/portal";
import { Empty } from "@/components/ui";
import { getPreview, requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { fmtShort } from "@/lib/format";
import { adminHref, categoryOf, isNotifFilter, matchesFilter, NOTIF_FILTERS } from "@/lib/notif-view";
import { loadNotifications } from "@/lib/portal-data";

export const metadata = { title: "Notifications · Game Palace" };

export default async function AdminNotifications({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const admin = await requireAdminPage();
  // during a read-only preview the shared URL belongs to the guest portal
  if (await getPreview()) redirect("/welcome/notifications");
  const f = (await searchParams).f;
  const filter = isNotifFilter(f) ? f : "all";
  const tz = (await ensureSettings()).timezone;
  const all = await loadNotifications({ id: admin.id, role: admin.role, name: admin.name });
  const rows = all.filter((n) => matchesFilter(n, filter));
  const unread = all.filter((r) => !r.readAt).length;
  const countOf = (id: string) => all.filter((n) => !n.readAt && (id === "all" || categoryOf(n) === id)).length;
  return (
    <div className="space-y-4" data-testid="admin-notifications">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Notifications</h1>
        {unread > 0 && (
          <form action={markAllNotificationsRead}><button className="btn btn-sm" data-testid="mark-all-read">Mark all read ({unread})</button></form>
        )}
      </div>
      <nav aria-label="Filter notifications" className="flex flex-wrap gap-1.5" data-testid="notif-filters">
        {NOTIF_FILTERS.map((x) => {
          const n = countOf(x.id);
          const on = x.id === filter;
          return (
            <Link key={x.id} href={x.id === "all" ? "/notifications" : `/notifications?f=${x.id}`} aria-current={on ? "true" : undefined} data-testid={`filter-${x.id}`}
              className={`rounded-full border px-3 py-1 text-sm font-medium ${on ? "border-brand bg-brand text-white" : "border-line bg-card text-walnut hover:bg-black/5"}`}>
              {x.label}{n > 0 && <span className={`ml-1.5 rounded-full px-1.5 text-xs font-bold ${on ? "bg-white/25" : "bg-amber text-white"}`}>{n}</span>}
            </Link>
          );
        })}
      </nav>
      {rows.length === 0 ? (
        <Empty>{filter === "all" ? "You're all caught up." : "Nothing in this category."}</Empty>
      ) : (
        <ul className="space-y-2" data-testid="notification-list">
          {rows.map((n) => {
            const href = adminHref(n.href);
            return (
              <li key={n.id} className={`card flex items-start justify-between gap-3 p-3 ${n.readAt ? "opacity-70" : "border-brand/40"}`} data-testid="notification" data-unread={n.readAt ? "0" : "1"} data-category={categoryOf(n)}>
                <div className="min-w-0">
                  <p className="font-medium text-walnut">{!n.readAt && <span aria-label="unread" className="mr-1.5 inline-block size-2 rounded-full bg-brand align-middle" />}{n.title}</p>
                  {n.body && <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-sm text-muted">{n.body}</p>}
                  <p className="mt-0.5 text-xs text-muted">{fmtShort(n.createdAt, tz)}</p>
                  {href && <Link className="link text-sm" href={href} data-testid="notification-open">Open</Link>}
                </div>
                {!n.readAt && (
                  <form action={markNotificationRead}><input type="hidden" name="id" value={n.id} /><button className="btn btn-sm">Read</button></form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
