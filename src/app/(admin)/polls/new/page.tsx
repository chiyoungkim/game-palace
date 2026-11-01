import { eq } from "drizzle-orm";
import { createPoll } from "@/app/actions/polls";
import { PollForm } from "@/components/PollForm";
import { PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { dayKey } from "@/lib/time";

export const metadata = { title: "New poll · Game Palace" };

export default async function NewPollPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const db = await getDb();
  const people = (await db.select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(eq(schema.users.disabled, false))).filter((u) => u.email).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="max-w-3xl">
      <PageHeader title="New poll" />
      <Section><PollForm action={createPoll} mode="admin" people={people} tz={s.timezone} today={dayKey(new Date(), s.timezone)} /></Section>
    </div>
  );
}
