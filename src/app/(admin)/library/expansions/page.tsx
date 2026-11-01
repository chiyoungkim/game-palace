import Link from "next/link";
import { asc } from "drizzle-orm";
import { ExpansionLinker } from "@/components/ExpansionLinker";
import { PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { suggestExpansionLinks } from "@/lib/expansions";

export default async function FindExpansions() {
  await requireAdminPage();
  const db = await getDb();
  const all = await db.select().from(schema.games).orderBy(asc(schema.games.name));
  const byId = new Map(all.map((g) => [g.id, g]));
  const suggestions = suggestExpansionLinks(all).map((s) => ({ gameId: s.gameId, gameName: byId.get(s.gameId)!.name, parentId: s.parentId, parentName: byId.get(s.parentId)!.name, reason: s.reason }));
  return (
    <>
      <PageHeader title="Find expansions" subtitle="Stack expansions behind their base game on the shelf." actions={<Link className="btn" href="/library">← Library</Link>} />
      <ExpansionLinker suggestions={suggestions} hasToken={!!process.env.BGG_API_TOKEN} />
    </>
  );
}
