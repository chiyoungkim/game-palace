import { requireAdminPage } from "@/lib/authz";
import { GameForm } from "@/components/GameForm";
import { PageHeader } from "@/components/ui";

export default async function NewGame() {
  await requireAdminPage();
  return (
    <>
      <PageHeader title="Add a game" />
      <GameForm />
    </>
  );
}
