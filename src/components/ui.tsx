import type { ReactNode } from "react";
import Link from "next/link";
import type { Warning } from "@/lib/rules";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, children, actions, className = "" }: { title?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`card p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-lg font-semibold text-walnut">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  approved: "bg-moss/15 text-moss",
  confirmed: "bg-moss/15 text-moss",
  done: "bg-moss/15 text-moss",
  clean: "bg-moss/15 text-moss",
  requested: "bg-amber/20 text-[#8a5f00]",
  pending: "bg-amber/20 text-[#8a5f00]",
  proposed: "bg-amber/20 text-[#8a5f00]",
  todo: "bg-sky/15 text-sky",
  in_use: "bg-sky/15 text-sky",
  declined: "bg-danger/15 text-danger",
  cancelled: "bg-danger/15 text-danger",
  dirty: "bg-danger/15 text-danger",
  urgent: "bg-danger text-white",
  low: "bg-danger/15 text-danger",
  skipped: "bg-muted/20 text-muted",
  private: "bg-plum/15 text-plum",
  admins_only: "bg-plum/15 text-plum",
  public: "bg-muted/15 text-muted",
  away: "bg-muted/20 text-muted",
  not_hosting: "bg-danger/15 text-danger",
};

export function Badge({ tone, children }: { tone: string; children?: ReactNode }) {
  return <span className={`badge ${TONES[tone] ?? "bg-muted/15 text-muted"}`}>{children ?? tone.replace("_", " ")}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

export function Warnings({ warnings, className = "" }: { warnings: Warning<string>[]; className?: string }) {
  if (warnings.length === 0) return null;
  return (
    <ul className={`space-y-2 ${className}`} aria-label="Warnings">
      {warnings.map((w) => (
        <li
          key={w.code}
          data-warning={w.code}
          className={`flex gap-2 rounded-lg border px-3 py-2 text-sm ${
            w.severity === "block" ? "border-danger/40 bg-danger/10 text-danger" : "border-amber/40 bg-amber/10 text-[#7a5200]"
          }`}
        >
          <span aria-hidden>{w.severity === "block" ? "⛔" : "⚠️"}</span>
          <span>
            <b className="mr-1 text-xs tracking-wide">{w.code}</b>
            {w.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Field({ label, children, hint, className = "", extra }: { label: string; children: ReactNode; hint?: string; className?: string; /** sits beside the label, outside it (for buttons) */ extra?: ReactNode }) {
  return (
    <div className={className}>
      {extra ? (
        <div className="flex flex-wrap items-baseline gap-x-2"><label className="label">{label}</label>{extra}</div>
      ) : (
        <label className="label">{label}</label>
      )}
      {children}
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Check({ name, label, defaultChecked }: { name: string; label: string; defaultChecked?: boolean }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-4 accent-brand" />
      {label}
    </label>
  );
}

export function LinkButton({ href, children, primary }: { href: string; children: ReactNode; primary?: boolean }) {
  return (
    <Link href={href} className={`btn ${primary ? "btn-primary" : ""}`}>
      {children}
    </Link>
  );
}

export function Hidden({ name, value }: { name: string; value: string | number }) {
  return <input type="hidden" name={name} value={value} />;
}

/** "Photo & backup storage: Connected (Vercel Blob)" status line for Settings. */
export function StorageStatus({ connected, text }: { connected: boolean; text: string }) {
  return (
    <p className={`mb-4 rounded-xl border px-4 py-2.5 text-sm ${connected ? "border-moss/30 bg-moss/10 text-moss" : "border-amber/40 bg-amber/10 text-[#7a5200]"}`} role={connected ? "status" : "alert"} data-testid="storage-status" data-connected={connected ? "1" : "0"}>
      <span className="font-medium">Photo &amp; backup storage:</span> {text}
    </p>
  );
}
