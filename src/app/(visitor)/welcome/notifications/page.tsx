import Link from "next/link";
import { markAllNotificationsRead, markNotificationRead } from "@/app/actions/portal";
import { Empty } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { fmtShort } from "@/lib/format";
import { loadNotifications } from "@/lib/portal-data";
import { guestHref } from "@/lib/notif-view";

export const metadata = { title: "Notifications · Game Palace" };

export default async function Notifications() {
  const user = await requireUserPage();
  const tz = (await ensureSettings()).timezone;
  const rows = await loadNotifications({ id: user.id, role: user.role, name: user.name });
  const unread = rows.filter((r) => !r.readAt).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Notifications</h1>
        {unread > 0 && (
          <form action={markAllNotificationsRead}><button className="btn btn-sm">Mark all read ({unread})</button></form>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty>You&apos;re all caught up.</Empty>
      ) : (
        <ul className="space-y-2" data-testid="notification-list">
          {rows.map((n) => (
            <li key={n.id} className={`card flex items-start justify-between gap-3 p-3 ${n.readAt ? "opacity-70" : "border-brand/40"}`} data-testid="notification" data-unread={n.readAt ? "0" : "1"}>
              <div className="min-w-0">
                <p className="font-medium text-walnut">{!n.readAt && <span aria-label="unread" className="mr-1.5 inline-block size-2 rounded-full bg-brand align-middle" />}{n.title}</p>
                {n.body && <p className="mt-0.5 line-clamp-3 text-sm text-muted">{n.body}</p>}
                <p className="mt-0.5 text-xs text-muted">{fmtShort(n.createdAt, tz)}</p>
                {n.href && <Link className="link text-sm" href={guestHref(n.href) ?? n.href}>Open</Link>}
              </div>
              {!n.readAt && (
                <form action={markNotificationRead}><input type="hidden" name="id" value={n.id} /><button className="btn btn-sm">Read</button></form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
