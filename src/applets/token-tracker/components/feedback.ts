import { createContext, useContext } from "react";

export interface ToastApi {
  /** plain message */
  say: (text: string, tone?: "info" | "error") => void;
  /** repeated events with the same key within a few seconds merge: count(key, 3, n => `Added ${n} Goblins`) */
  count: (key: string, amount: number, text: (total: number) => string) => void;
}
export interface ConfirmOptions { title: string; body?: string; confirm: string; danger?: boolean }
export type ConfirmFn = (o: ConfirmOptions) => Promise<boolean>;

export const ToastContext = createContext<ToastApi>({ say: () => {}, count: () => {} });
export const ConfirmContext = createContext<ConfirmFn>(async () => false);
export const useToast = () => useContext(ToastContext);
export const useConfirm = () => useContext(ConfirmContext);
