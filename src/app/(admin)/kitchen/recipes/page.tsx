import Link from "next/link";
import { deleteRecipe } from "@/app/actions/kitchen";
import { ConfirmButton } from "@/components/client";
import { KitchenTabs } from "@/components/KitchenTabs";
import { Markdown } from "@/components/Markdown";
import { RecipeForm } from "@/components/RecipeForm";
import { Empty, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { formatIngredient } from "@/lib/ingredients";

export const metadata = { title: "Recipes · Game Palace" };

export default async function RecipesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const db = await getDb();
  const all = (await db.select().from(schema.recipes)).sort((a, b) => a.name.localeCompare(b.name));
  const editing = sp.edit ? all.find((r) => String(r.id) === sp.edit) : undefined;
  return (
    <>
      <PageHeader title="Kitchen" subtitle="Recipes you cook for guests. Only admins can see this." />
      <KitchenTabs current="/kitchen/recipes" />
      <Section title={editing ? `Edit ${editing.name}` : "New recipe"}>
        <RecipeForm key={editing?.id ?? "new"} recipe={editing ? { id: editing.id, name: editing.name, servings: editing.servings, ingredients: editing.ingredients, instructions: editing.instructions, link: editing.link, tags: editing.tags } : undefined} />
        {editing && <Link className="mt-2 inline-block text-sm text-brand underline" href="/kitchen/recipes">Cancel editing</Link>}
      </Section>
      <Section title={`Recipes (${all.length})`}>
        {all.length === 0 ? <Empty>No recipes yet.</Empty> : (
          <ul className="space-y-2" data-testid="recipe-list">
            {all.map((r) => (
              <li key={r.id} className="card p-3" data-testid="recipe">
                <details>
                  <summary className="flex cursor-pointer items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <span className="text-xs text-muted">serves {r.servings} · {r.ingredients.length} ingredients</span>
                    {r.tags.map((t) => <span key={t} className="rounded-full bg-cream px-2 text-xs">{t}</span>)}
                  </summary>
                  <ul className="mt-2 list-disc pl-5 text-sm">{r.ingredients.map((i, n) => <li key={n}>{formatIngredient(i)} <span className="text-xs text-muted">· {i.aisle}</span></li>)}</ul>
                  {r.instructions && <div className="prose-sm mt-2 text-sm"><Markdown source={r.instructions} /></div>}
                  {r.link && <p className="mt-2 text-sm"><a className="text-brand underline" href={r.link} target="_blank" rel="noopener noreferrer">Original recipe</a></p>}
                  <div className="mt-3 flex gap-2">
                    <Link className="btn btn-sm" href={`/kitchen/recipes?edit=${r.id}`}>Edit</Link>
                    <form action={deleteRecipe}><Hidden name="id" value={r.id} /><ConfirmButton message={`Delete ${r.name}? Meals using it keep their date but lose the recipe.`}>Delete</ConfirmButton></form>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
