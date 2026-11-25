import AdminLayout from "../(admin)/layout";
import VisitorLayout from "../(visitor)/layout";
import { getCurrentUser, getPreview } from "@/lib/authz";

export const dynamic = "force-dynamic";

/** Pages every signed-in person can open at one URL (the assistant): admins get the sidebar, everyone else the visitor nav. */
export default async function SharedLayout({ children }: { children: React.ReactNode }) {
  const [user, preview] = await Promise.all([getCurrentUser(), getPreview()]);
  if (user?.role === "admin" && !preview) return <AdminLayout>{children}</AdminLayout>;
  return <VisitorLayout>{children}</VisitorLayout>;
}
