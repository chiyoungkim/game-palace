import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deletePerson, setPersonDisabled, setPersonRole } from "@/app/actions/people";
import { ActionForm, ConfirmButton } from "@/components/client";
import { PersonForm } from "@/components/PersonForm";
import { Badge, Hidden, LinkButton, PageHeader, Section } from "@/components/ui";
import { loadHouse } from "@/lib/data";
import { fmtRange, fmtShort } from "@/lib/format";
import { PrivateNotes } from "@/components/PrivateNotes";
import { loadFavorites } from "@/lib/favorites-data";
import { adminEmailsFromEnv, isAdminEmail } from "@/lib/roles";
import { hasGuest } from "@/lib/stay-guests";

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdminPage();
  const { id } = await params;
  const house = await loadHouse();
  const person = house.users.find((u) => u.id === Number(id));
  if (!person) notFound();
  const stays = house.stays.filter((s) => hasGuest(s, person.id)).sort((a, b) => b.arriveAt.getTime() - a.arriveAt.getTime());
  const tz = house.settings.timezone;
  const favorites = (await loadFavorites([person.id])).get(person.id) ?? [];
  const pinned = isAdminEmail(person.email, adminEmailsFromEnv());
  return (
    <>
      <PageHeader
        title={person.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span className={`badge ${person.role === "admin" ? "bg-brand/15 text-brand" : "bg-muted/15 text-muted"}`} data-testid="role-badge">{person.role}</span>
            {person.disabled && <Badge tone="cancelled">disabled</Badge>}
            {!person.email && <span className="badge bg-muted/20 text-muted">No sign-in</span>}
            {pinned && <span className="badge bg-plum/15 text-plum">ADMIN_EMAILS</span>}
            <span>{person.lastLoginAt ? `Last sign-in ${fmtShort(person.lastLoginAt, tz)}` : "Never signed in"}</span>
            {person.id === me.id && <span>(you)</span>}
          </span>
        }
        actions={<LinkButton href={`/stays/new?guest=${person.id}`}>+ New stay</LinkButton>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <PersonForm person={person} people={house.users} />
          <PrivateNotes userId={person.id} name={person.name} adminNotes={person.adminNotes} favorites={favorites} />
        </div>
        <div className="space-y-4">
          <Section title="Access">
            <div className="space-y-3">
              <ActionForm action={setPersonRole} className="flex flex-wrap items-center gap-2">
                <Hidden name="id" value={person.id} />
                {person.role === "visitor" ? (
                  <button name="role" value="admin" className="btn btn-primary btn-sm">Make admin</button>
                ) : (
                  <button name="role" value="visitor" className="btn btn-sm">Make visitor</button>
                )}
                <span className="text-xs text-muted">Admins manage everything; visitors see a read-only view.</span>
              </ActionForm>
              <ActionForm action={setPersonDisabled} className="flex flex-wrap items-center gap-2">
                <Hidden name="id" value={person.id} />
                {person.disabled ? (
                  <button className="btn btn-sm">Enable sign-in</button>
                ) : (
                  <>
                    <input type="hidden" name="disabled" value="on" />
                    <button className="btn btn-danger btn-sm">Disable sign-in</button>
                  </>
                )}
                <span className="text-xs text-muted">Disabled people are signed out immediately.</span>
              </ActionForm>
            </div>
          </Section>
          <Section title="Stay history">
            {stays.length === 0 ? (
              <p className="text-sm text-muted">No stays yet.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {stays.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                    <Link href={`/stays/${s.id}`} className="hover:underline">{fmtRange(s.arriveAt, s.departAt, tz)}</Link>
                    <Badge tone={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {stays.length === 0 && !pinned && person.id !== me.id && (
            <ActionForm action={deletePerson}>
              <Hidden name="id" value={person.id} />
              <ConfirmButton message={`Delete ${person.name}?`}>Delete person</ConfirmButton>
            </ActionForm>
          )}
        </div>
      </div>
    </>
  );
}
