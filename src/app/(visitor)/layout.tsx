import { eq } from "drizzle-orm";
import { logout } from "@/app/actions/auth";
import { DevBanner } from "@/components/DevBanner";
import { GuestViewBar, PreviewBanner, PreviewPicker } from "@/components/PreviewBits";
import { VisitorNav } from "@/components/VisitorNav";
import { getDb, schema } from "@/db";
import { aiEnabled } from "@/lib/ai/config";
import { devLoginEnabled } from "@/lib/auth";
import { getCurrentUser, getPreview, requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { isOptedIn } from "@/lib/gpp-data";
import { unreadCount } from "@/lib/inbox";
import { loadOpenPolls } from "@/lib/polls-data";
import { tallyVisibleFor } from "@/lib/integration/split-link";

export const dynamic = "force-dynamic";

export default async function VisitorLayout({ children }: { children: React.ReactNode }) {
  // `user` is the person whose portal this is: the signed-in person, or the previewed person during an admin's read-only preview.
  const user = await requireUserPage();
  const real = await getCurrentUser();
  const previewing = await getPreview();
  const settings = await ensureSettings();
  const [unread, openPolls] = await Promise.all([unreadCount(user.id), loadOpenPolls({ id: user.id, role: user.role })]);
  const pollDot = openPolls.some((p) => !p.iVoted);
  const adminHere = real?.role === "admin" && !previewing;
  let people: { id: number; name: string }[] = [];
  if (real?.role === "admin") {
    const db = await getDb();
    people = (await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.disabled, false))).filter((p) => p.id !== real.id).sort((a, b) => a.name.localeCompare(b.name));
  }
  return (
    <>
      {previewing && <PreviewBanner name={previewing.name} />}
      {adminHere && <GuestViewBar people={people} />}
      <VisitorNav houseName={settings.houseName} userName={user.name} unread={unread} isAdmin={adminHere} logout={logout} pollDot={pollDot} tallyUrl={tallyVisibleFor(user)} points={await isOptedIn(user.id)} ask={aiEnabled()} adminExtra={adminHere ? <PreviewPicker people={people} className="flex-wrap" /> : undefined} />
      <main className="mx-auto w-full max-w-5xl px-4 min-[1400px]:max-w-6xl pb-28 pt-5 lg:pb-10">
        {devLoginEnabled() && <div className="mb-4"><DevBanner /></div>}
        {previewing ? (
          <fieldset disabled title={`Previewing as ${previewing.name} — actions are disabled`} className="preview-readonly m-0 min-w-0 border-0 p-0" data-testid="preview-readonly">{children}</fieldset>
        ) : children}
      </main>
    </>
  );
}
