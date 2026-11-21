import Link from "next/link";
import { notFound } from "next/navigation";
import { getPreview, requireUserPage } from "@/lib/authz";
import { canUseApplet, getApplet } from "@/lib/applets/registry";
import { AppletHost } from "./AppletHost";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ applet: string }> }) {
  const a = getApplet((await params).applet);
  return { title: a?.name ?? "Tools" };
}

export default async function AppletPage({ params }: { params: Promise<{ applet: string }> }) {
  const { applet: id } = await params;
  const user = await requireUserPage();
  const preview = await getPreview();
  const applet = getApplet(id);
  if (!applet || !canUseApplet(id, preview ? "visitor" : user.role)) notFound();
  return (
    <div className="space-y-4">
      <div>
        <Link href="/tools" className="link text-sm">← All tools</Link>
        <h1 className="mt-1 text-2xl font-semibold text-walnut"><span aria-hidden>{applet.icon}</span> {applet.name}</h1>
      </div>
      {preview ? (
        <p className="card p-4 text-sm text-muted" data-testid="tools-preview-notice">Tools are switched off while you preview as {preview.name}. Their saved tool data is private to them.</p>
      ) : (
        <AppletHost appletId={id} />
      )}
    </div>
  );
}
