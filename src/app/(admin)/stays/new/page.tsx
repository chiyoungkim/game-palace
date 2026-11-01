import { requireAdminPage } from "@/lib/authz";
import { StayForm } from "@/components/StayForm";
import { PageHeader } from "@/components/ui";
import { loadHouse } from "@/lib/data";

export default async function NewStay({ searchParams }: { searchParams: Promise<{ guest?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const house = await loadHouse();
  return (
    <div className="max-w-3xl">
      <PageHeader title="New stay" subtitle="Enter a stay on behalf of a guest. It starts as requested; approve it from the stay page." />
      <StayForm house={house} defaults={{ guestId: sp.guest ? Number(sp.guest) : undefined }} />
    </div>
  );
}
