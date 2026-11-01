import { requireAdminPage } from "@/lib/authz";
import { PersonForm } from "@/components/PersonForm";
import { PageHeader } from "@/components/ui";
import { loadHouse } from "@/lib/data";

export default async function NewPerson() {
  await requireAdminPage();
  const house = await loadHouse();
  return (
    <div className="max-w-3xl">
      <PageHeader title="Add person" subtitle="Add an email if they should be able to sign in with Google." />
      <PersonForm people={house.users} />
    </div>
  );
}
