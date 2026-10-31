import { logout } from "@/app/actions/auth";
import { DevBanner } from "@/components/DevBanner";
import { devLoginEnabled } from "@/lib/auth";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function VisitorLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUserPage();
  const settings = await ensureSettings();
  return (
    <>
      <header className="flex items-center justify-between gap-3 bg-walnut px-4 py-3 text-[#f6ead4]">
        <span className="font-display text-lg font-semibold">🎲 {settings.houseName}</span>
        <div className="flex items-center gap-3 text-sm">
          <span className="hidden sm:inline">{user.name}</span>
          {user.role === "admin" && <Link href="/" className="btn btn-sm">Admin</Link>}
          <form action={logout}><button className="btn btn-sm">Log out</button></form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        {devLoginEnabled() && <div className="mb-4"><DevBanner /></div>}
        {children}
      </main>
    </>
  );
}
