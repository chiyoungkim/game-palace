import Link from "next/link";
import { deleteMealEntry, saveMealEntry } from "@/app/actions/kitchen";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { KitchenTabs } from "@/components/KitchenTabs";
import { Hidden, PageHeader } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { loadMealWeek } from "@/lib/kitchen-data";
import { currentWeekStart, mondayOf } from "@/lib/meals";
import { shiftDayKey } from "@/lib/time";

export const metadata = { title: "Meal plan · Game Palace" };
const SLOTS = ["breakfast", "lunch", "dinner", "snack", "other"] as const;

export default async function KitchenPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const s = await ensureSettings();
  const thisWeek = currentWeekStart(new Date(), s.timezone);
  const weekStart = sp.week && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? mondayOf(sp.week) : thisWeek;
  const data = await loadMealWeek(weekStart);
  const href = (w: string) => `/kitchen?week=${w}`;
  return (
    <>
      <PageHeader title="Kitchen" subtitle="Plan meals, then build the grocery list. Only admins can see this." />
      <KitchenTabs current="/kitchen" week={weekStart} />
      <div className="mb-4 flex items-center justify-between gap-2" data-testid="week-nav">
        <Link className="btn btn-sm" href={href(shiftDayKey(weekStart, -7))}>← Prev</Link>
        <div className="text-center">
          <h2 className="font-display text-lg font-semibold" data-testid="week-label">Week of {data.days[0].label}</h2>
          {weekStart !== thisWeek && <Link className="text-xs text-brand underline" href={href(thisWeek)}>Back to this week</Link>}
        </div>
        <Link className="btn btn-sm" href={href(shiftDayKey(weekStart, 7))}>Next →</Link>
      </div>
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3 min-[1600px]:grid-cols-7!" data-testid="meal-week">
        {data.days.map((day) => (
          <section key={day.date} className="card min-w-0 p-3" data-testid="meal-day" data-date={day.date}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display font-semibold">{day.label}</h3>
              <span className="text-sm text-muted" data-testid="headcount">{day.headcount} eating</span>
            </div>
            {day.events.map((e, i) => (
              <p key={i} className="text-xs text-muted">🎉 {e.title}{e.n > 0 ? ` · ${e.n} RSVP'd` : ""}</p>
            ))}
            {day.people.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-muted" data-testid="in-house">
                {day.people.map((p) => (
                  <li key={p.id}>🛏 {p.name}{p.likes.length > 0 ? <span className="text-plum"> · likes {p.likes.slice(0, 4).join(", ")}</span> : null}</li>
                ))}
              </ul>
            )}
            <ul className="mt-2 space-y-1">
              {day.entries.map((e) => (
                <li key={e.id} className="flex items-center gap-2 rounded-lg border border-line bg-white px-2 py-1.5 text-sm" data-testid="meal-entry">
                  <span className="w-16 shrink-0 text-xs uppercase text-muted">{e.slot}</span>
                  <span className="min-w-0 flex-1">{e.title} <span className="text-muted">×{e.servings}{e.override == null ? " (auto)" : ""}</span></span>
                  <form action={deleteMealEntry}><Hidden name="id" value={e.id} /><ConfirmButton message={`Remove ${e.title}?`} className="btn btn-sm">×</ConfirmButton></form>
                </li>
              ))}
            </ul>
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium text-brand">Add a meal</summary>
              <ActionForm action={saveMealEntry} resetOnSuccess className="mt-2 grid grid-cols-2 gap-2" data-testid="meal-form">
                <Hidden name="date" value={day.date} />
                <select name="slot" className="input" aria-label="Meal" defaultValue="dinner">{SLOTS.map((x) => <option key={x} value={x}>{x}</option>)}</select>
                <input name="servings" type="number" min={1} max={100} className="input" placeholder={`Servings (${day.headcount})`} aria-label="Servings override" />
                <select name="recipeId" className="input col-span-2" aria-label="Recipe" defaultValue="">
                  <option value="">Pick a recipe…</option>
                  {data.recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <input name="freeText" className="input col-span-2" placeholder="…or type what you're making" aria-label="Free text" maxLength={160} />
                <input name="notes" className="input col-span-2" placeholder="Notes" aria-label="Notes" maxLength={300} />
                <div className="col-span-2"><Submit className="btn btn-primary btn-sm">Add</Submit></div>
              </ActionForm>
            </details>
          </section>
        ))}
      </div>
      <p className="mt-4 text-sm"><Link className="text-brand underline" href={`/kitchen/groceries?week=${weekStart}`}>Build the grocery list for this week →</Link></p>
    </>
  );
}
