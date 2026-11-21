import AdminLayout from "../(admin)/layout";
import VisitorLayout from "../(visitor)/layout";
import { getCurrentUser, getPreview } from "@/lib/authz";

export const dynamic = "force-dynamic";

/** Tools live at one URL for everyone, but each person gets their own chrome: admins the sidebar, visitors the visitor nav (and an admin previewing someone sees that person's). */
export default async function ToolsLayout({ children }: { children: React.ReactNode }) {
  const [user, preview] = await Promise.all([getCurrentUser(), getPreview()]);
  if (user?.role === "admin" && !preview) return <AdminLayout>{children}</AdminLayout>;
  return <VisitorLayout>{children}</VisitorLayout>;
}
