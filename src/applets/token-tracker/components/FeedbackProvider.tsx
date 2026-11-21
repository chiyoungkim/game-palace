"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmContext, ToastContext, type ConfirmFn, type ConfirmOptions, type ToastApi } from "./feedback";
import { Modal } from "./Modal";

interface ToastItem { id: number; key: string | null; total: number; text: string; tone: "info" | "error" }
export const MAX_TOASTS = 2;
const LIFE_MS = 2500;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [ask, setAsk] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const seq = useRef(0);

  const expire = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.set(id, setTimeout(() => { timers.current.delete(id); setToasts((l) => l.filter((x) => x.id !== id)); }, LIFE_MS));
  }, []);
  useEffect(() => { const m = timers.current; return () => m.forEach(clearTimeout); }, []);

  const push = useCallback((next: Omit<ToastItem, "id">, merge: boolean) => {
    setToasts((list) => {
      const same = merge && next.key ? list.find((x) => x.key === next.key) : undefined;
      if (same) { expire(same.id); return list.map((x) => (x.id === same.id ? { ...x, total: x.total + next.total, text: next.text } : x)); }
      const id = ++seq.current;
      expire(id);
      return [...list, { ...next, id }].slice(-MAX_TOASTS);
    });
  }, [expire]);

  const api = useMemo<ToastApi>(() => ({
    say: (text, tone = "info") => push({ key: null, total: 1, text, tone }, false),
    count: (key, amount, text) => {
      // the running total is kept in the item; the text is rebuilt from it
      setToasts((list) => {
        const same = list.find((x) => x.key === key);
        const total = (same?.total ?? 0) + amount;
        if (same) { expire(same.id); return list.map((x) => (x.id === same.id ? { ...x, total, text: text(total) } : x)); }
        const id = ++seq.current; expire(id);
        return [...list, { id, key, total, text: text(total), tone: "info" as const }].slice(-MAX_TOASTS);
      });
    },
  }), [push, expire]);

  const confirm = useCallback<ConfirmFn>((o) => new Promise((resolve) => setAsk({ ...o, resolve })), []);
  const answer = (v: boolean) => { ask?.resolve(v); setAsk(null); };

  return (
    <ToastContext.Provider value={api}>
      <ConfirmContext.Provider value={confirm}>
        {children}
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[55] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:pr-6" aria-live="polite" data-testid="toasts">
          {toasts.map((t) => (
            <button type="button" key={t.id} role="status" data-testid="toast" aria-label={`${t.text}. Tap to dismiss`} onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))}
              className={`pointer-events-auto max-w-[min(24rem,calc(100vw-2rem))] truncate rounded-full px-3.5 py-1.5 text-center text-[13px] font-medium shadow-lg max-md:[&:not(:last-child)]:hidden md:whitespace-normal md:break-words md:rounded-2xl md:px-4 md:py-2 md:text-sm ${t.tone === "error" ? "bg-danger text-white" : "bg-walnut text-white"}`}>{t.text}</button>
          ))}
        </div>
        {ask && (
          <Modal title={ask.title} onClose={() => answer(false)} small>
            {ask.body && <p className="text-sm text-muted">{ask.body}</p>}
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn flex-1" onClick={() => answer(false)} data-testid="confirm-cancel">Cancel</button>
              <button type="button" className={`btn flex-1 ${ask.danger ? "btn-danger" : "btn-primary"}`} onClick={() => answer(true)} data-testid="confirm-ok">{ask.confirm}</button>
            </div>
          </Modal>
        )}
      </ConfirmContext.Provider>
    </ToastContext.Provider>
  );
}
