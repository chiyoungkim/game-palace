import { Markdown } from "@/components/Markdown";
import { Empty } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { loadGuide } from "@/lib/portal-data";

export const metadata = { title: "House guide · Game Palace" };

/** Only sections this person may see (canSeeGuideSection, decided on the server). */
export default async function Guide() {
  const user = await requireUserPage();
  const sections = await loadGuide({ id: user.id, role: user.role, name: user.name }, new Date());
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">House guide</h1>
        <p className="mt-0.5 text-sm text-muted">Wi-Fi, parking, house rules and more. Some sections appear once your stay is approved.</p>
      </div>
      {sections.length === 0 ? (
        <Empty>Nothing here yet.</Empty>
      ) : (
        sections.map((s) => (
          <section key={s.id} id={`s${s.id}`} className="card p-4 sm:p-5" data-testid="guide-section">
            <h2 className="mb-2 text-lg font-semibold text-walnut">{s.title}</h2>
            <Markdown source={s.body} />
          </section>
        ))
      )}
    </div>
  );
}
