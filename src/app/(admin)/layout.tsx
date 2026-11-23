import { Nav } from "@/components/AdminNav";
import { GppToast } from "@/components/GppToast";
import { DevBanner } from "@/components/DevBanner";
import { logout } from "@/app/actions/auth";
import { devLoginEnabled } from "@/lib/auth";
import { getPreview, requireAdminPage } from "@/lib/authz";
import { PreviewBanner } from "@/components/PreviewBits";
import { ensureSettings } from "@/lib/data";
import { pendingRequestCount, unreadCount } from "@/lib/inbox";
import { fmtShort } from "@/lib/format";
import { adminHref } from "@/lib/notif-view";
import { loadNotifications } from "@/lib/portal-data";
import { tallyVisibleFor } from "@/lib/integration/split-link";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Layouts are not re-run on every client navigation, so each page also calls requireAdminPage().
  const user = await requireAdminPage();
  const settings = await ensureSettings();
  const previewing = await getPreview();
  const [pending, unread, latest] = await Promise.all([pendingRequestCount(), unreadCount(user.id), loadNotifications({ id: user.id, role: user.role, name: user.name })]);
  const recent = latest.slice(0, 10).map((n) => ({ id: n.id, title: n.title, body: n.body, href: adminHref(n.href), when: fmtShort(n.createdAt, settings.timezone), unread: !n.readAt }));
  return (
    <>
      {previewing && <PreviewBanner name={previewing.name} />}
      <Nav houseName={settings.houseName} logout={logout} userName={user.name} pending={pending} unread={unread} recent={recent} tallyUrl={tallyVisibleFor(user)} />
      <main className="w-full px-4 py-5 md:ml-60 md:w-auto md:px-8 md:py-8 lg:px-10">
        <div>
          {devLoginEnabled() && <div className="mb-4"><DevBanner /></div>}
          {children}
        </div>
      </main>
      <GppToast />
    </>
  );
}
