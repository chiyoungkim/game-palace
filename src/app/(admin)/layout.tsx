import { Nav } from "@/components/client";
import { DevBanner } from "@/components/DevBanner";
import { logout } from "@/app/actions/auth";
import { devLoginEnabled } from "@/lib/auth";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { pendingRequestCount, unreadCount } from "@/lib/inbox";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Layouts are not re-run on every client navigation, so each page also calls requireAdminPage().
  const user = await requireAdminPage();
  const settings = await ensureSettings();
  const [pending, unread] = await Promise.all([pendingRequestCount(), unreadCount(user.id)]);
  return (
    <>
      <Nav houseName={settings.houseName} logout={logout} userName={user.name} pending={pending} unread={unread} />
      <main className="mx-auto w-full max-w-6xl px-4 py-5 md:ml-60 md:w-auto md:max-w-none md:px-8 md:py-8 lg:px-10">
        <div className="mx-auto max-w-6xl">
          {devLoginEnabled() && <div className="mb-4"><DevBanner /></div>}
          {children}
        </div>
      </main>
    </>
  );
}
