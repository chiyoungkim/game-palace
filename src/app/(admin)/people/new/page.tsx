import { requireAdminPage } from "@/lib/authz";
import { PersonForm } from "@/components/PersonForm";
import { PageHeader } from "@/components/ui";
import { loadHouse } from "@/lib/data";

export default async function NewPerson() {
  await requireAdminPage();
  const house = await loadHouse();
  return (
    <>
      <PageHeader title="Add person" subtitle="They'll be able to sign in with this Google email." />
      <PersonForm people={house.users} />
    </>
  );
}
