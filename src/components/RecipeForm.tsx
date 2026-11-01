"use client";

import { useState } from "react";
import { saveRecipe } from "@/app/actions/kitchen";
import { ActionForm, Submit } from "@/components/client";
import { Field, Hidden } from "@/components/ui";
import { AISLES, fmtQty, parseIngredientLine, ingredientsToText } from "@/lib/ingredients";

export interface RecipeValues {
  id?: number;
  name: string;
  servings: number;
  ingredients: { name: string; qty: number | null; unit: string | null; aisle: string }[];
  instructions: string | null;
  link: string | null;
  tags: string[];
}

export function RecipeForm({ recipe }: { recipe?: RecipeValues }) {
  const [text, setText] = useState(recipe ? ingredientsToText(recipe.ingredients) : "");
  // aisle overrides keyed by line index; start from saved aisles
  const [overrides, setOverrides] = useState<Record<number, string>>(() => Object.fromEntries((recipe?.ingredients ?? []).map((i, n) => [n, i.aisle])));
  const lines = text.split(/\r?\n/);
  const rows = lines.map((l, idx) => ({ idx, p: parseIngredientLine(l) })).filter((r) => r.p);
  return (
    <ActionForm action={saveRecipe} className="space-y-3" data-testid="recipe-form">
      {recipe?.id ? <Hidden name="id" value={recipe.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field label="Recipe name"><input name="name" className="input" required maxLength={120} defaultValue={recipe?.name ?? ""} /></Field>
        <Field label="Serves"><input name="servings" type="number" min={1} max={100} className="input" defaultValue={recipe?.servings ?? 4} /></Field>
      </div>
      <Field label="Ingredients" hint="One per line, like: 2 lb chicken thighs / 1 can black beans / salt">
        <textarea name="ingredients" rows={7} className="input font-mono text-sm" value={text} onChange={(e) => setText(e.target.value)} placeholder={"2 lb chicken thighs\n1 can black beans\nsalt"} />
      </Field>
      {rows.length > 0 && (
        <div className="rounded-lg border border-line bg-cream/50 p-2" data-testid="ingredient-preview">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">How we read it (change the aisle if needed)</p>
          <ul className="space-y-1">
            {rows.map(({ idx, p }) => {
              const key = idx;
              return (
                <li key={idx} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate"><b>{p!.qty != null ? fmtQty(p!.qty) : ""}</b> {p!.unit ?? ""} {p!.name}</span>
                  <select aria-label={`Aisle for ${p!.name}`} name="aisles" className="input !w-auto py-1 text-xs" value={overrides[key] ?? p!.aisle} onChange={(e) => setOverrides({ ...overrides, [key]: e.target.value })}>
                    {AISLES.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Field label="Instructions / notes" hint="Markdown is fine."><textarea name="instructions" rows={5} className="input" defaultValue={recipe?.instructions ?? ""} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Link"><input name="link" type="url" className="input" placeholder="https://" defaultValue={recipe?.link ?? ""} /></Field>
        <Field label="Tags" hint="Comma separated"><input name="tags" className="input" defaultValue={recipe?.tags.join(", ") ?? ""} /></Field>
      </div>
      <Submit>Save recipe</Submit>
    </ActionForm>
  );
}
