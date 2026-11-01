import { proposePoll } from "@/app/actions/portal";
import { PollForm } from "@/components/PollForm";
import { Section } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { dayKey } from "@/lib/time";

export const metadata = { title: "Suggest a poll · Game Palace" };

export default async function ProposePollPage() {
  await requireUserPage();
  const s = await ensureSettings();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-walnut">Suggest a poll</h1>
      <p className="text-sm text-muted">Tell us what to decide. The hosts open it for everyone to vote.</p>
      <Section><PollForm action={proposePoll} mode="visitor" tz={s.timezone} today={dayKey(new Date(), s.timezone)} /></Section>
    </div>
  );
}
