import { saveGame } from "@/app/actions/library";
import { ActionForm, BggLookup, Submit } from "@/components/client";
import { ParentPicker } from "@/components/ParentPicker";
import { Check, Field, Hidden } from "@/components/ui";
import type { Game } from "@/lib/data";

export function GameForm({ game, bases = [] }: { game?: Game; bases?: { id: number; name: string }[] }) {
  const bgg = !!process.env.BGG_API_TOKEN;
  return (
    <ActionForm action={saveGame} className="card space-y-4 p-4 sm:p-6">
      {game && <Hidden name="id" value={game.id} />}
      {bgg && <BggLookup />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input name="name" className="input" required defaultValue={game?.name} /></Field>
        <Field label="Kind">
          <select name="kind" className="input" defaultValue={game?.kind ?? "board"}>
            <option value="board">Board game</option>
            <option value="mtg_deck">MTG deck</option>
            <option value="video">Video game</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Min players"><input type="number" min={1} name="minPlayers" className="input" defaultValue={game?.minPlayers ?? ""} /></Field>
        <Field label="Max players"><input type="number" min={1} name="maxPlayers" className="input" defaultValue={game?.maxPlayers ?? ""} /></Field>
        <Field label="Play time (minutes)"><input type="number" min={1} name="playTimeMinutes" className="input" defaultValue={game?.playTimeMinutes ?? ""} /></Field>
        <Field label="Complexity (1 light – 5 heavy)"><input type="number" min={1} max={5} name="complexity" className="input" defaultValue={game?.complexity ?? ""} /></Field>
        <Field label="Tags" hint="Comma separated: co-op, strategy, party" className="sm:col-span-2"><input name="tags" className="input" defaultValue={game?.tags.join(", ") ?? ""} /></Field>
        <Field label="Description" className="sm:col-span-2"><textarea name="description" rows={3} className="input" defaultValue={game?.description ?? ""} /></Field>
        <Field label="Box image URL" hint="Paste a link, or upload a photo below."><input name="imageUrl" className="input" defaultValue={game?.imageUrl ?? ""} placeholder="https://…" /></Field>
        <Field label="Upload box photo"><input type="file" name="imageFile" accept="image/png,image/jpeg,image/webp,image/gif" className="input" /></Field>
        <Field label="Shelf / location"><input name="location" className="input" defaultValue={game?.location ?? ""} placeholder="Living room, shelf 2" /></Field>
        <Field label="BoardGameGeek id"><input type="number" name="bggId" className="input" defaultValue={game?.bggId ?? ""} /></Field>
        <Field label="Condition notes" className="sm:col-span-2"><input name="conditionNotes" className="input" defaultValue={game?.conditionNotes ?? ""} placeholder="Missing 2 meeples" /></Field>
      </div>
      <fieldset className="rounded-lg border border-line p-3">
        <legend className="px-1 text-sm font-semibold text-walnut">Expansion?</legend>
        <Field label="This is an expansion of…" hint="Pick the base game; it will stack behind it on the shelf. Leave empty for a regular game.">
          <ParentPicker bases={bases.filter((b) => b.id !== game?.id)} defaultValue={game?.parentGameId ?? null} />
        </Field>
        <Check name="isExpansion" label="Mark as expansion even without a base game" defaultChecked={game?.isExpansion} />
      </fieldset>
      <Check name="available" label="Available to borrow / play" defaultChecked={game ? game.available : true} />
      <Submit>{game ? "Save game" : "Add to library"}</Submit>
    </ActionForm>
  );
}
