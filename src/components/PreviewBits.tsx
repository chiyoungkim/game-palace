import Link from "next/link";
import { startPreview, stopPreview } from "@/app/actions/preview";

/** Shown on every page while an admin previews the guest portal as someone. */
export function PreviewBanner({ name }: { name: string }) {
  return (
    <div role="status" className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-danger px-4 py-2 text-center text-sm font-semibold text-white" data-testid="preview-banner">
      <span>Previewing as {name} (read-only)</span>
      <form action={stopPreview}><button className="rounded-full bg-white px-3 py-0.5 text-xs font-bold text-danger" data-testid="exit-preview">Exit preview</button></form>
    </div>
  );
}

/** "Preview as…" picker. Read-only; nothing the admin does there is saved. */
export function PreviewPicker({ people, className = "" }: { people: { id: number; name: string }[]; className?: string }) {
  if (people.length === 0) return null;
  return (
    <form action={startPreview} className={`flex items-center gap-1.5 ${className}`} data-testid="preview-picker">
      <label className="flex items-center gap-1 text-xs">Preview as
        <select name="userId" className="input w-auto py-0.5 text-xs text-walnut" aria-label="Preview as">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </label>
      <button className="rounded-full border border-current px-2.5 py-0.5 text-xs font-semibold" data-testid="start-preview">Preview</button>
    </form>
  );
}

/** Slim bar for an admin looking at the guest portal as themselves. */
export function GuestViewBar({ people }: { people: { id: number; name: string }[] }) {
  return (
    <div className="hidden items-center justify-center gap-4 bg-amber/25 px-4 py-1 text-xs text-walnut lg:flex" data-testid="admin-bar">
      <span>You&apos;re viewing the guest portal as yourself · <Link href="/" className="font-semibold underline" data-testid="back-to-admin">Back to admin</Link></span>
      <PreviewPicker people={people} />
    </div>
  );
}
