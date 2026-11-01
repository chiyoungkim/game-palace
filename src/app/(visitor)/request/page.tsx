import { RequestForm } from "@/components/RequestForm";
import { requireUserPage } from "@/lib/authz";
import { loadRequestForm } from "@/lib/portal-data";

export const metadata = { title: "Request a stay · Game Palace" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function RequestPage({ searchParams }: { searchParams: Promise<{ arrive?: string; depart?: string; event?: string }> }) {
  const user = await requireUserPage();
  const sp = await searchParams;
  const data = await loadRequestForm({ id: user.id, role: user.role, name: user.name }, new Date());
  const arrive = sp.arrive && DATE.test(sp.arrive) ? `${sp.arrive}T15:00` : "";
  const depart = sp.depart && DATE.test(sp.depart) ? `${sp.depart}T11:00` : "";
  const event = sp.event && data.events.some((e) => e.value === sp.event) ? sp.event : "";
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Request a stay</h1>
        <p className="mt-0.5 text-sm text-muted">The hosts will review it and let you know. You can change or withdraw it until it&apos;s approved.</p>
      </div>
      <RequestForm
        data={data}
        initial={{ arriveAt: arrive, departAt: depart, withPartner: false, placeMode: "palace", preferredRoomId: null, elsewhereLabel: "", elsewhereAddress: "", bringingDog: data.defaults.hasDog, dogCount: 1, pickupNeeded: false, pickupDetails: "", earlyCheckin: false, lateCheckout: false, dietaryNotes: "", plusOneNotes: "", event, visibility: "public", guestNotes: "" }}
      />
    </div>
  );
}
