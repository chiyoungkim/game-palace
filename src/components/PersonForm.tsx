import { savePerson } from "@/app/actions/people";
import { ActionForm, Submit } from "@/components/client";
import { Check, Field, Hidden } from "@/components/ui";
import type { User } from "@/lib/data";

export function PersonForm({ person, people }: { person?: User; people: User[] }) {
  return (
    <ActionForm action={savePerson} className="card space-y-4 p-4 sm:p-6">
      {person && <Hidden name="id" value={person.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input name="name" className="input" required defaultValue={person?.name} /></Field>
        <Field label="Email (optional)" hint="Add an email if they should be able to sign in. It must be their Google account email.">
          <input name="email" type="email" className="input" defaultValue={person?.email ?? ""} />
        </Field>
        {!person && (
          <Field label="Role" hint="Visitors get a read-only view. Admins can manage everything (needs an email).">
            <select name="role" className="input" defaultValue="visitor">
              <option value="visitor">Visitor</option>
              <option value="admin">Admin</option>
            </select>
          </Field>
        )}
        <Field label="Phone"><input name="phone" type="tel" className="input" defaultValue={person?.phone ?? ""} /></Field>
        <Field label="Partner (couple link)">
          <select name="partnerUserId" className="input" defaultValue={person?.partnerUserId ?? ""}>
            <option value="">None</option>
            {people.filter((g) => g.id !== person?.id).map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Check name="hasDog" label="Has a dog" defaultChecked={person?.hasDog} />
        <Check name="petAllergy" label="Pet allergy" defaultChecked={person?.petAllergy} />
        <Check name="gppEnabled" label="Earns Game Palace Points (GPP)" defaultChecked={person?.gppEnabled} />
        <Field label="Dog notes" className="sm:col-span-2"><input name="dogNotes" className="input" defaultValue={person?.dogNotes ?? ""} placeholder="Name, breed, quirks" /></Field>
        <Field label="Notes" className="sm:col-span-2"><textarea name="notes" rows={3} className="input" defaultValue={person?.notes ?? ""} /></Field>
      </div>
      <Submit>{person ? "Save person" : "Add and invite"}</Submit>
    </ActionForm>
  );
}
