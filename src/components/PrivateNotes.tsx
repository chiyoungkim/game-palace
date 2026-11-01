import { addFavorite, deleteFavorite, saveAdminNotes } from "@/app/actions/private-notes";
import { ActionForm, Submit } from "@/components/client";
import { Field, Hidden, Section } from "@/components/ui";
import type { FavoriteLike } from "@/lib/likes";

const CATS: { v: "snack" | "drink" | "food" | "other"; label: string; icon: string }[] = [
  { v: "snack", label: "Snacks", icon: "🍿" },
  { v: "drink", label: "Drinks", icon: "🥤" },
  { v: "food", label: "Food", icon: "🍽" },
  { v: "other", label: "Other", icon: "✨" },
];

/** ADMIN ONLY section (rendered on the admin People page, which is guarded by requireAdminPage). */
export function PrivateNotes({ userId, name, adminNotes, favorites }: { userId: number; name: string; adminNotes: string | null; favorites: (FavoriteLike & { id: number })[] }) {
  return (
    <Section title="🔒 Private notes (only admins see this)" className="border-plum/40">
      <p className="mb-3 text-xs text-muted">{name.split(/\s+/)[0]} never sees any of this, not even on their own profile.</p>
      <ActionForm action={saveAdminNotes} className="space-y-2" data-testid="admin-notes-form">
        <Hidden name="id" value={userId} />
        <Field label="Notes"><textarea name="adminNotes" rows={3} className="input" defaultValue={adminNotes ?? ""} placeholder="Gift ideas, quirks, things to remember…" /></Field>
        <Submit className="btn btn-sm">Save private notes</Submit>
      </ActionForm>
      <h3 className="mb-2 mt-5 text-sm font-semibold uppercase tracking-wide text-muted">Favorites to stock</h3>
      <div className="space-y-3" data-testid="favorites">
        {CATS.map((c) => {
          const items = favorites.filter((f) => f.category === c.v);
          if (items.length === 0) return null;
          return (
            <div key={c.v}>
              <p className="text-xs font-semibold text-muted">{c.icon} {c.label}</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {items.map((f) => (
                  <li key={f.id} className="flex items-center gap-1 rounded-full border border-line bg-white py-0.5 pl-2.5 pr-1 text-sm" data-testid="favorite">
                    {f.item}{f.notes ? <span className="text-muted"> ({f.notes})</span> : null}
                    <form action={deleteFavorite}><Hidden name="id" value={f.id} /><button aria-label={`Remove ${f.item}`} className="size-6 rounded-full text-muted hover:bg-danger/10 hover:text-danger">×</button></form>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {favorites.length === 0 && <p className="text-sm text-muted">Nothing yet. Add what they love and it lands on the grocery list when they visit.</p>}
      </div>
      <ActionForm action={addFavorite} resetOnSuccess className="mt-3 grid grid-cols-[auto_1fr] gap-2 sm:grid-cols-[auto_1fr_1fr_auto]" data-testid="favorite-form">
        <Hidden name="userId" value={userId} />
        <select name="category" className="input" aria-label="Category" defaultValue="snack">
          {CATS.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
        </select>
        <input name="item" className="input" placeholder="LaCroix" required aria-label="Item" maxLength={80} />
        <input name="notes" className="input" placeholder="the lime one" aria-label="Notes" maxLength={120} />
        <Submit className="btn btn-primary btn-sm">Add</Submit>
      </ActionForm>
    </Section>
  );
}
