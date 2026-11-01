import Link from "next/link";
import { ImportClient } from "@/components/ImportClient";
import { PageHeader } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";

export default async function ImportPage() {
  await requireAdminPage();
  return (
    <div className="max-w-4xl">
      <PageHeader title="Import games" subtitle="Bring in your BoardGameGeek collection or a plain list of names." actions={<Link className="btn" href="/library">← Library</Link>} />
      <ImportClient />
    </div>
  );
}
