import { ChatClient } from "@/components/ask/ChatClient";
import { PageHeader } from "@/components/ui";
import { aiEnabled } from "@/lib/ai/config";
import { fmtUsd } from "@/lib/ai/cost";
import { budgetStatus } from "@/lib/ai/usage";
import { listConversations } from "@/lib/assistant/chat";
import { getCurrentUser, getPreview, requireUserPage } from "@/lib/authz";
import { getNote } from "@/lib/brain";
import { ensureSettings } from "@/lib/data";

export const metadata = { title: "Ask the house · Game Palace" };

const STARTERS = {
  visitor: ["What's the wifi?", "Is the basement free next weekend?", "What games do you have for 6 people?"],
  admin: ["Who's here this weekend?", "What chores are left this week?", "Add propane to the grocery list"],
};

/** The house assistant. Everyone signed in can open it; what it can see and do depends on who they are. */
export default async function Ask({ searchParams }: { searchParams: Promise<{ notes?: string }> }) {
  const user = await requireUserPage();
  const real = await getCurrentUser();
  const previewing = await getPreview();
  const isAdmin = real?.role === "admin" && !previewing;
  const on = aiEnabled();
  const sp = await searchParams;

  if (!on && !isAdmin) {
    return (
      <div className="mx-auto max-w-xl">
        <PageHeader title="Ask the house" />
        <p className="card p-4 text-sm text-muted" data-testid="ask-off">The house assistant isn&apos;t switched on right now. The house guide has the basics.</p>
      </div>
    );
  }
  if (!on) {
    return (
      <div className="mx-auto max-w-xl">
        <PageHeader title="Ask the house" />
        <p className="card p-4 text-sm" data-testid="ask-off">Add ANTHROPIC_API_KEY in Vercel to turn this on.</p>
      </div>
    );
  }

  const settings = await ensureSettings();
  const [conversations, budget] = await Promise.all([listConversations(user.id), isAdmin ? budgetStatus(new Date(), settings.timezone) : Promise.resolve(null)]);
  // "Ask about these" from /brain: admins only, and only notes that exist.
  const pinned: { id: number; title: string }[] = [];
  if (isAdmin && sp.notes) {
    for (const raw of sp.notes.split(",").slice(0, 20)) {
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) continue;
      const n = await getNote(id);
      if (n) pinned.push({ id: n.id, title: n.title || n.body.slice(0, 40) });
    }
  }
  return (
    <ChatClient
      role={isAdmin ? "admin" : "visitor"}
      previewing={!!previewing}
      starters={STARTERS[isAdmin ? "admin" : "visitor"]}
      initialConversations={conversations.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt.toISOString() }))}
      pinned={pinned}
      spend={budget ? { text: `AI spend this month: ${fmtUsd(budget.spentUsd)} of ${fmtUsd(budget.budgetUsd)}`, exceeded: budget.exceeded } : null}
    />
  );
}
