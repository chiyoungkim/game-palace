import { logout } from "@/app/actions/auth";
import { DevBanner } from "@/components/DevBanner";
import { VisitorNav } from "@/components/VisitorNav";
import { devLoginEnabled } from "@/lib/auth";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { unreadCount } from "@/lib/inbox";

export const dynamic = "force-dynamic";

export default async function VisitorLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUserPage();
  const settings = await ensureSettings();
  const unread = await unreadCount(user.id);
  return (
    <>
      <VisitorNav houseName={settings.houseName} userName={user.name} unread={unread} isAdmin={user.role === "admin"} logout={logout} />
      <main className="mx-auto w-full max-w-5xl px-4 min-[1400px]:max-w-6xl pb-28 pt-5 lg:pb-10">
        {devLoginEnabled() && <div className="mb-4"><DevBanner /></div>}
        {children}
      </main>
    </>
  );
}
