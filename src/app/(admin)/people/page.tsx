import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { startPreview } from "@/app/actions/preview";
import { loadHouse } from "@/lib/data";
import { loadPointsOverview } from "@/lib/gpp-data";
import { fmtDay } from "@/lib/format";
import { Badge, Empty, LinkButton, PageHeader } from "@/components/ui";
import { hasGuest } from "@/lib/stay-guests";
import { giveTallyAccessBulk } from "@/app/actions/tally";
import { ActionForm } from "@/components/client";
import { linkSecret } from "@/lib/integration/sign";

export default async function PeoplePage() {
  const me = await requireAdminPage();
  const house = await loadHouse();
  const points = new Map((await loadPointsOverview()).cards.map((c) => [c.id, c.balance]));
  const people = [...house.users].sort((a, b) => Number(b.role === "admin") - Number(a.role === "admin") || a.name.localeCompare(b.name));
  const tz = house.settings.timezone;
  const tally = !!linkSecret();
  return (
    <>
      <PageHeader title="People" subtitle={`${people.length} people · add an email to let them sign in`} actions={<LinkButton primary href="/people/new">+ Add person</LinkButton>} />
      {tally && people.length > 0 && (
        <ActionForm action={giveTallyAccessBulk} id="tally-bulk" className="mb-3 flex flex-wrap items-center gap-2" data-testid="tally-bulk">
          <button className="btn btn-sm" data-testid="tally-bulk-submit">Give Tally access to selected</button>
          <span className="text-xs text-muted">Tick people below. Tally creates or links their account; nobody is removed from Tally if you later switch it off here.</span>
        </ActionForm>
      )}
      {people.length === 0 ? (
        <Empty>No people yet.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {people.map((g) => {
            const partner = g.partnerUserId ? house.userById.get(g.partnerUserId) : null;
            const count = house.stays.filter((s) => hasGuest(s, g.id) && s.status === "approved").length;
            return (
              <li key={g.id}>
                <Link href={`/people/${g.id}`} className={`card block p-4 hover:border-brand/50 ${g.disabled ? "opacity-60" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-walnut">
                        {g.name}
                        <span className={`badge ${g.role === "admin" ? "bg-brand/15 text-brand" : "bg-muted/15 text-muted"}`}>{g.role}</span>
                        {points.has(g.id) && <span className="badge bg-amber/25 text-walnut" data-testid="gpp-badge">⭐ {points.get(g.id)} GPP</span>}
                        {g.tallyAccess && <span className="badge bg-moss/15 text-moss" data-testid="tally-badge">Tally</span>}
                        {g.disabled && <Badge tone="cancelled">disabled</Badge>}
                        {g.joinedVia === "signup" && <span className="badge bg-brand/10 text-walnut" data-testid="joined-badge">Joined via sign-up · {fmtDay(g.createdAt, tz)}</span>}
                        {!g.email && <span className="badge bg-muted/20 text-muted" data-testid="no-signin">No sign-in</span>}
                      </div>
                      <div className="text-sm text-muted">{g.email ?? "no email"}</div>
                    </div>
                    <span className="text-xs text-muted">{count} stay{count === 1 ? "" : "s"}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {partner && <span className="badge bg-plum/15 text-plum">💑 with {partner.name.split(" ")[0]}</span>}
                    {g.hasDog && <span className="badge bg-amber/20 text-[#8a5f00]">🐕 dog</span>}
                    {g.petAllergy && <Badge tone="low">pet allergy</Badge>}
                    <span className="ml-auto text-xs text-muted">{g.lastLoginAt ? `last sign-in ${fmtDay(g.lastLoginAt, tz)}` : "never signed in"}</span>
                  </div>
                </Link>
                {tally && !g.tallyAccess && (
                  <label className="mt-1 flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" name="ids" value={g.id} form="tally-bulk" data-testid="tally-select" /> Select for Tally</label>
                )}
                {g.id !== me.id && !g.disabled && (
                  <form action={startPreview} className="mt-1 text-right"><input type="hidden" name="userId" value={g.id} /><button className="text-xs font-medium text-brand underline" data-testid="preview-as">Preview as {g.name.split(" ")[0]}</button></form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
