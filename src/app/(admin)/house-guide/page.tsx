import { asc } from "drizzle-orm";
import { deleteGuideSection, moveGuideSection, saveGuideSection } from "@/app/actions/guide";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Markdown } from "@/components/Markdown";
import { Field, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";

export const metadata = { title: "House guide · Game Palace" };

const VIS = [
  { v: "everyone_signed_in", label: "Everyone signed in" },
  { v: "staying_guests", label: "Staying guests only (approved house stay, until 1 day after)" },
  { v: "admins_only", label: "Admins only" },
];

export default async function HouseGuideAdmin() {
  await requireAdminPage();
  const db = await getDb();
  const rows = await db.select().from(schema.houseGuideSections).orderBy(asc(schema.houseGuideSections.sortOrder), asc(schema.houseGuideSections.id));
  return (
    <div className="max-w-4xl">
      <PageHeader title="House guide" subtitle="Wi-Fi, door code, parking, rules, trash day. Guests read this at /guide. Markdown: **bold**, - lists, [links](https://…)." />
      <div className="space-y-4">
        {rows.map((r, i) => (
          <Section key={r.id} title={r.title} actions={
            <div className="flex gap-1">
              <form action={moveGuideSection}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="up" /><button className="btn btn-sm" disabled={i === 0} aria-label="Move up">↑</button></form>
              <form action={moveGuideSection}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="down" /><button className="btn btn-sm" disabled={i === rows.length - 1} aria-label="Move down">↓</button></form>
            </div>
          }>
            <ActionForm action={saveGuideSection} className="space-y-3">
              <Hidden name="id" value={r.id} />
              <Field label="Title"><input className="input" name="title" defaultValue={r.title} required /></Field>
              <Field label="Who can see it">
                <select className="input" name="visibility" defaultValue={r.visibility}>
                  {VIS.map((v) => <option key={v.v} value={v.v}>{v.label}</option>)}
                </select>
              </Field>
              <Field label="Text (Markdown)"><textarea className="input font-mono text-sm" name="body" rows={6} defaultValue={r.body} /></Field>
              <details className="text-sm"><summary className="cursor-pointer text-muted">Preview</summary><div className="mt-2"><Markdown source={r.body} /></div></details>
              <div className="flex gap-2"><Submit>Save</Submit></div>
            </ActionForm>
            <form action={deleteGuideSection} className="mt-2"><Hidden name="id" value={r.id} /><ConfirmButton message="Delete this section?">Delete section</ConfirmButton></form>
          </Section>
        ))}
        <Section title="Add a section">
          <ActionForm action={saveGuideSection} resetOnSuccess className="space-y-3" data-testid="new-section">
            <Field label="Title"><input className="input" name="title" required placeholder="Wi-Fi" /></Field>
            <Field label="Who can see it">
              <select className="input" name="visibility" defaultValue="staying_guests">
                {VIS.map((v) => <option key={v.v} value={v.v}>{v.label}</option>)}
              </select>
            </Field>
            <Field label="Text (Markdown)"><textarea className="input font-mono text-sm" name="body" rows={5} /></Field>
            <Submit>Add section</Submit>
          </ActionForm>
        </Section>
      </div>
    </div>
  );
}
