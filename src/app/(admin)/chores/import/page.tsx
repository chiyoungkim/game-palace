import Link from "next/link";
import { ChoreImport } from "@/components/ChoreImport";
import { PageHeader } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { loadHouse } from "@/lib/data";

export const metadata = { title: "Import chores · Game Palace" };

export default async function ImportChoresPage() {
  await requireAdminPage();
  const house = await loadHouse();
  return (
    <div className="max-w-5xl">
      <PageHeader title="Import chores" subtitle="Paste a list, check the preview, then import." actions={<Link className="btn" href="/chores?tab=all">Back to chores</Link>} />
      <ChoreImport spaces={house.spaces.map((s) => ({ id: s.id, name: s.name }))} admins={house.users.filter((u) => u.role === "admin" && !u.disabled).map((u) => ({ id: u.id, name: u.name }))} />
    </div>
  );
}
