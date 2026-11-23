import { eq } from "drizzle-orm";
import { addGroceryRunChore, addManualGroceryItem, clearCheckedGroceries, deleteGroceryItem, generateGroceryList, saveStaples, toggleGroceryItem } from "@/app/actions/kitchen";
import { ActionForm, Submit } from "@/components/client";
import { CopyText } from "@/components/CopyText";
import { KitchenTabs } from "@/components/KitchenTabs";
import { Check, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { groceryLink } from "@/lib/integration/split-data";
import { ensureSettings } from "@/lib/data";
import { groceryText } from "@/lib/groceries";
import { AISLES, formatIngredient } from "@/lib/ingredients";
import { currentWeekStart, mondayOf } from "@/lib/meals";
import { fmt, parseLocalInput, shiftDayKey } from "@/lib/time";
import Link from "next/link";

export const metadata = { title: "Groceries · Game Palace" };

export default async function GroceriesPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const me = await requireAdminPage();
  const sp = await searchParams;
  const s = await ensureSettings();
  const thisWeek = currentWeekStart(new Date(), s.timezone);
  const weekStart = sp.week && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? mondayOf(sp.week) : thisWeek;
  const db = await getDb();
  const list = (await db.select().from(schema.groceryLists).where(eq(schema.groceryLists.weekStart, weekStart)))[0];
  const items = list ? await db.select().from(schema.groceryItems).where(eq(schema.groceryItems.listId, list.id)) : [];
  const text = groceryText(items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit, aisle: i.aisle, checked: i.checked })), AISLES);
  const label = fmt(parseLocalInput(weekStart, s.timezone), s.timezone, "MMM d");
  const stapleText = s.staples.map((x) => `${formatIngredient(x)} | ${x.frequency}`).join("\n");
  const grouped = AISLES.map((a) => ({ aisle: a, items: items.filter((i) => i.aisle === a).sort((x, y) => Number(x.checked) - Number(y.checked) || x.name.localeCompare(y.name)) })).filter((g) => g.items.length > 0);
  const checkedCount = items.filter((i) => i.checked).length;
  return (
    <>
      <PageHeader title="Kitchen" subtitle="Groceries for the week. Only admins can see this." />
      <KitchenTabs current="/kitchen/groceries" week={weekStart} />
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link className="btn btn-sm" href={`/kitchen/groceries?week=${shiftDayKey(weekStart, -7)}`}>← Prev</Link>
        <h2 className="font-display text-lg font-semibold" data-testid="week-label">Week of {label}</h2>
        <Link className="btn btn-sm" href={`/kitchen/groceries?week=${shiftDayKey(weekStart, 7)}`}>Next →</Link>
      </div>

      <Section title="Build the list">
        <ActionForm action={generateGroceryList} className="space-y-2" data-testid="generate-form">
          <Hidden name="weekStart" value={weekStart} />
          <Check name="includeNearby" label="Also include guests staying nearby" defaultChecked={list?.includeNearby ?? false} />
          <Check name="includeRsvp" label="Include favorites of people RSVP'd to events this week" defaultChecked={list?.includeRsvp ?? false} />
          <p className="text-xs text-muted">Pulls from the meal plan, favorites of guests staying this week, low kitchen supplies and your staples. Regenerating keeps your own items and anything already checked.</p>
          <Submit>{list ? "Regenerate" : "Generate list"}</Submit>
        </ActionForm>
      </Section>

      <Section title={`Shopping list${items.length ? ` (${items.length - checkedCount} to get)` : ""}`} actions={items.length > 0 ? (
        <div className="flex gap-2">
          <CopyText text={text} />
          <SplitButton href={await groceryLink(me, weekStart)} />
          {checkedCount > 0 && <form action={clearCheckedGroceries}><Hidden name="weekStart" value={weekStart} /><button className="btn btn-sm" data-testid="clear-checked">Clear checked</button></form>}
        </div>
      ) : undefined}>
        {items.length === 0 ? <p className="text-sm text-muted" data-testid="grocery-empty">Nothing on the list yet. Generate it above, or add items by hand.</p> : (
          <div className="space-y-4" data-testid="grocery-list">
            {grouped.map((g) => (
              <div key={g.aisle} data-testid="aisle" data-aisle={g.aisle}>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{g.aisle}</h3>
                <ul className="divide-y divide-line rounded-xl border border-line bg-white">
                  {g.items.map((i) => (
                    <li key={i.id} className={`flex items-center gap-3 px-3 py-2 ${i.checked ? "opacity-50" : ""}`} data-testid="grocery-item" data-checked={i.checked}>
                      <form action={toggleGroceryItem} className="shrink-0">
                        <Hidden name="id" value={i.id} />
                        <input type="hidden" name="checked" value={i.checked ? "false" : "true"} />
                        <button aria-label={`${i.checked ? "Uncheck" : "Check"} ${i.name}`} className={`flex size-8 items-center justify-center rounded-lg border-2 text-lg ${i.checked ? "border-moss bg-moss text-white" : "border-line"}`}>{i.checked ? "✓" : ""}</button>
                      </form>
                      <div className="min-w-0 flex-1">
                        <p className={`font-medium ${i.checked ? "line-through" : ""}`}>{formatIngredient(i)}</p>
                        {i.sources.length > 0 && <p className="truncate text-xs text-muted">{i.sources.join(" · ")}</p>}
                      </div>
                      <form action={deleteGroceryItem}><Hidden name="id" value={i.id} /><button aria-label={`Remove ${i.name}`} className="size-8 rounded-lg text-muted hover:bg-danger/10 hover:text-danger">×</button></form>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
        <ActionForm action={addManualGroceryItem} resetOnSuccess className="mt-4 flex gap-2" data-testid="manual-form">
          <Hidden name="weekStart" value={weekStart} />
          <input name="line" className="input flex-1" placeholder="Add an item, like 2 lb apples" aria-label="Add item" maxLength={120} required />
          <Submit className="btn btn-primary">Add</Submit>
        </ActionForm>
      </Section>

      <Section title="Grocery run">
        <ActionForm action={addGroceryRunChore} className="flex flex-wrap items-end gap-2" data-testid="run-form">
          <input type="date" name="date" className="input !w-auto" aria-label="Day" defaultValue={shiftDayKey(weekStart, 0)} required />
          <Submit className="btn btn-sm">Add &quot;Grocery run&quot; to chores</Submit>
        </ActionForm>
      </Section>

      <Section title="Staples">
        <ActionForm action={saveStaples} className="space-y-2" data-testid="staples-form">
          <p className="text-xs text-muted">Things you buy every time. One per line; add &quot;| biweekly&quot; for every other week.</p>
          <textarea name="staples" rows={4} className="input font-mono text-sm" defaultValue={stapleText} placeholder={"1 gallon milk | weekly\ncoffee beans | biweekly"} aria-label="Staples" />
          <Submit className="btn btn-sm">Save staples</Submit>
        </ActionForm>
      </Section>
    </>
  );
}
