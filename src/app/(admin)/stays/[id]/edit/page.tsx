import { requireAdminPage } from "@/lib/authz";
import { notFound } from "next/navigation";
import { StayForm } from "@/components/StayForm";
import { PageHeader } from "@/components/ui";
import { loadHouse } from "@/lib/data";

export default async function EditStay({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const house = await loadHouse();
  const stay = house.stays.find((s) => s.id === Number(id));
  if (!stay) notFound();
  return (
    <div className="max-w-3xl">
      <PageHeader title="Edit stay" subtitle="Changes re-sync the cleaning schedule if the stay is approved." />
      <StayForm house={house} stay={stay} />
    </div>
  );
}
