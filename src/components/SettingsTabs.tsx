import Link from "next/link";

const TABS = [
  { href: "/settings", label: "General & BGG", key: "general" },
  { href: "/settings/calendar", label: "Calendar sync", key: "calendar" },
  { href: "/settings/connector", label: "Claude connector", key: "connector" },
  { href: "/settings/integrations", label: "Integrations", key: "integrations" },
  { href: "/settings/backups", label: "Backups", key: "backups" },
  { href: "/settings/errors", label: "Errors", key: "errors" },
];

export function SettingsTabs({ current }: { current: "general" | "calendar" | "connector" | "integrations" | "backups" | "errors" }) {
  return (
    <nav aria-label="Settings sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line" data-testid="settings-tabs">
      {TABS.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${t.key === current ? "border-brand text-brand" : "border-transparent text-muted hover:text-walnut"}`}>{t.label}</Link>
      ))}
    </nav>
  );
}
