import { requireAdminPage } from "@/lib/authz";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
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
  return (
    <>
      <PageHeader title={`Edit ${game.name}`} />
      <GameForm game={game} />
      <form action={deleteGame} className="mt-4">
        <Hidden name="id" value={game.id} />
        <ConfirmButton message={`Delete ${game.name} from the library?`}>Delete game</ConfirmButton>
      </form>
    </>
  );
}
