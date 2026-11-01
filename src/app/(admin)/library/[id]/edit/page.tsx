import { requireAdminPage } from "@/lib/authz";
import { notFound } from "next/navigation";
import { and, asc, eq, isNull } from "drizzle-orm";
import { deleteGame } from "@/app/actions/library";
import { ConfirmButton } from "@/components/client";
import { GameForm } from "@/components/GameForm";
import { Hidden, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";

export default async function EditGame({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const db = await getDb();
  const game = (await db.select().from(schema.games).where(eq(schema.games.id, Number(id))))[0];
  if (!game) notFound();
  const bases = await db.select({ id: schema.games.id, name: schema.games.name }).from(schema.games).where(and(isNull(schema.games.parentGameId), eq(schema.games.isExpansion, false))).orderBy(asc(schema.games.name));
  return (
    <>
      <PageHeader title={`Edit ${game.name}`} />
      <GameForm game={game} bases={bases} />
      <form action={deleteGame} className="mt-4">
        <Hidden name="id" value={game.id} />
        <ConfirmButton message={`Delete ${game.name} from the library?`}>Delete game</ConfirmButton>
      </form>
    </>
  );
}
