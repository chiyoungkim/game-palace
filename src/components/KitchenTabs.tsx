import Link from "next/link";

const TABS = [["/kitchen", "Meal plan"], ["/kitchen/recipes", "Recipes"], ["/kitchen/groceries", "Groceries"]] as const;

export function KitchenTabs({ current, week }: { current: string; week?: string }) {
  return (
    <nav className="mb-4 flex gap-1 border-b border-line" aria-label="Kitchen sections">
      {TABS.map(([href, label]) => (
        <Link key={href} href={week && href !== "/kitchen/recipes" ? `${href}?week=${week}` : href} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${current === href ? "border-brand text-brand" : "border-transparent text-muted hover:text-walnut"}`} aria-current={current === href ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
