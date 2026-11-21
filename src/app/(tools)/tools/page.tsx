import Link from "next/link";
import { getPreview, requireUserPage } from "@/lib/authz";
import { appletsFor } from "@/lib/applets/registry";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tools" };

export default async function ToolsPage() {
  const user = await requireUserPage();
  const preview = await getPreview();
  const real = preview ? "visitor" : user.role;
  const list = appletsFor(real === "admin" ? "admin" : "visitor");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-walnut">Tools</h1>
        <p className="mt-1 text-sm text-muted">Handy little tools. What you save in a tool is private to you.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {list.map((a) => (
          <li key={a.id}>
            <Link href={a.route} className="card flex min-h-24 items-start gap-3 p-4 hover:border-brand" data-testid={`tool-${a.id}`}>
              <span className="text-3xl" aria-hidden>{a.icon}</span>
              <span><b className="block text-base text-walnut">{a.name}</b><span className="text-sm text-muted">{a.description}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
