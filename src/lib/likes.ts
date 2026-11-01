/** "Alex likes: LaCroix (lime), Takis". Pure; the caller must be admin-guarded (favorites are admin-only data). */
export interface FavoriteLike {
  category: string;
  item: string;
  notes: string | null;
}

export const favoriteLabel = (f: Pick<FavoriteLike, "item" | "notes">) => (f.notes?.trim() ? `${f.item.trim()} (${f.notes.trim()})` : f.item.trim());

export function likesLine(name: string, favs: FavoriteLike[], max = 6): string | null {
  if (favs.length === 0) return null;
  const first = name.trim().split(/\s+/)[0] || name;
  const shown = favs.slice(0, max).map(favoriteLabel);
  const more = favs.length > max ? ` +${favs.length - max} more` : "";
  return `${first} likes: ${shown.join(", ")}${more}`;
}
