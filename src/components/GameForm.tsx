import { resetToBgg } from "@/app/actions/bgg-refresh";
import { saveGame } from "@/app/actions/library";
import { ActionForm, BggLookup, Submit } from "@/components/client";
import { ParentPicker } from "@/components/ParentPicker";
import { Check, Field, Hidden } from "@/components/ui";
import type { Game } from "@/lib/data";

/** Beside a BGG-sourced field's label: a lock and "Reset to BGG" when the admin has edited it by hand. */
function L({ game, field }: { game?: Game; field: string }) {
  if (!game?.bggId || !game.bggLockedFields.includes(field)) return null;
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <span title="You edited this, so refreshes from BoardGameGeek leave it alone." data-testid={`lock-${field}`}>
        <span aria-hidden="true">🔒</span>
        <span className="sr-only">Locked: kept as you set it.</span>
      </span>
      <button type="submit" formAction={resetToBgg.bind(null, field)} formNoValidate className="link" data-testid={`reset-${field}`}>
        Reset to BGG
      </button>
    </span>
  );
}

export function GameForm({ game, bases = [] }: { game?: Game; bases?: { id: number; name: string }[] }) {
  const bgg = !!process.env.BGG_API_TOKEN;
  return (
    <ActionForm action={saveGame} className="card space-y-4 p-4 sm:p-6">
      {game && <Hidden name="id" value={game.id} />}
      {bgg && <BggLookup />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" extra={<L game={game} field="name" />}><input name="name" className="input" required defaultValue={game?.name} /></Field>
        <Field label="Kind">
          <select name="kind" className="input" defaultValue={game?.kind ?? "board"}>
            <option value="board">Board game</option>
            <option value="mtg_deck">MTG deck</option>
            <option value="video">Video game</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Min players" extra={<L game={game} field="minPlayers" />}><input type="number" min={1} name="minPlayers" className="input" defaultValue={game?.minPlayers ?? ""} /></Field>
        <Field label="Max players" extra={<L game={game} field="maxPlayers" />}><input type="number" min={1} name="maxPlayers" className="input" defaultValue={game?.maxPlayers ?? ""} /></Field>
        <Field label="Play time (minutes)" extra={<L game={game} field="playTimeMinutes" />}><input type="number" min={1} name="playTimeMinutes" className="input" defaultValue={game?.playTimeMinutes ?? ""} /></Field>
        <Field label="Complexity (1.0 light – 5.0 heavy)" extra={<L game={game} field="complexity" />}><input type="number" min={1} max={5} step={0.01} name="complexity" className="input" defaultValue={game?.complexity ?? ""} /></Field>
        <Field label="Tags" hint="Comma separated: co-op, strategy, party" className="sm:col-span-2"><input name="tags" className="input" defaultValue={game?.tags.join(", ") ?? ""} /></Field>
        <Field label="Description" extra={<L game={game} field="description" />} className="sm:col-span-2"><textarea name="description" rows={3} className="input" defaultValue={game?.description ?? ""} /></Field>
        <Field label="Box image URL" extra={<L game={game} field="imageUrl" />} hint="Paste a link, or upload a photo below."><input name="imageUrl" className="input" defaultValue={game?.imageUrl ?? ""} placeholder="https://…" /></Field>
        <Field label="Upload box photo"><input type="file" name="imageFile" accept="image/png,image/jpeg,image/webp,image/gif" className="input" /></Field>
        <Field label="Shelf / location"><input name="location" className="input" defaultValue={game?.location ?? ""} placeholder="Living room, shelf 2" /></Field>
        <Field label="Year published" extra={<L game={game} field="yearPublished" />}><input type="number" min={1} max={2200} name="yearPublished" className="input" defaultValue={game?.yearPublished ?? ""} /></Field>
        <Field label="BoardGameGeek id"><input type="number" name="bggId" className="input" defaultValue={game?.bggId ?? ""} /></Field>
        <div className="sm:col-span-2">
          <Check name="bggSync" label="Keep in sync with BGG (refreshes update the fields you haven't edited)" defaultChecked={game ? game.bggSync || game.bggId == null : true} />
        </div>
        <Field label="Condition notes" className="sm:col-span-2"><input name="conditionNotes" className="input" defaultValue={game?.conditionNotes ?? ""} placeholder="Missing 2 meeples" /></Field>
      </div>
      <fieldset className="rounded-lg border border-line p-3">
        <legend className="px-1 text-sm font-semibold text-walnut">Expansion?</legend>
        <Field label="This is an expansion of…" extra={<L game={game} field="parentGameId" />} hint="Pick the base game; it will stack behind it on the shelf. Leave empty for a regular game.">
          <ParentPicker bases={bases.filter((b) => b.id !== game?.id)} defaultValue={game?.parentGameId ?? null} />
        </Field>
        <Check name="isExpansion" label={game?.bggId && game.bggLockedFields.includes("isExpansion") ? "Mark as expansion even without a base game (locked)" : "Mark as expansion even without a base game"} defaultChecked={game?.isExpansion} />
      </fieldset>
      <Check name="available" label="Available to borrow / play" defaultChecked={game ? game.available : true} />
      <Submit>{game ? "Save game" : "Add to library"}</Submit>
    </ActionForm>
  );
}
