"use client";

import { useActionState } from "react";
import { fillFromBgg } from "@/app/actions/import";
import { Submit } from "@/components/client";

export function FillBgg() {
  const [state, action] = useActionState(async () => fillFromBgg(), null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <Submit className="btn" pendingText="Asking BGG… (can take a minute)">Fill details from BGG</Submit>
      {state?.error && <p role="alert" className="max-w-xs text-xs text-danger">{state.error}</p>}
      {state?.ok && <p role="status" className="max-w-xs text-xs text-moss">{state.message}</p>}
    </form>
  );
}
