import { requireAdminPage } from "@/lib/authz";
import { GameForm } from "@/components/GameForm";
import { PageHeader } from "@/components/ui";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";

export default async function NewGame() {
  await requireAdminPage();
  const db = await getDb();
  const bases = await db.select({ id: schema.games.id, name: schema.games.name, bggId: schema.games.bggId }).from(schema.games).where(and(isNull(schema.games.parentGameId), eq(schema.games.isExpansion, false))).orderBy(asc(schema.games.name));
  return (
    <div className="max-w-3xl">
      <PageHeader title="Add a game" />
      <GameForm bases={bases} />
    </div>
  );
}
