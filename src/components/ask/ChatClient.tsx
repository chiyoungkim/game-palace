"use client";

import { MessageSquarePlus, Menu, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { saveAnswerAsNote } from "@/app/actions/brain";
import { Markdown } from "@/components/Markdown";

type Card = { id: string; tool: string; summary: string; status: string; expiresAt: string };
type Part = { type: "text"; text: string } | { type: "tool"; name: string; label?: string } | { type: "confirm"; action: Card };
type Msg = { key: string; role: "user" | "assistant"; parts: Part[]; pinned?: number };
type Conv = { id: number; title: string; updatedAt: string };

type Ev =
  | { t: "conversation"; id: number; title: string }
  | { t: "text"; v: string }
  | { t: "tool"; id: string; name: string; label: string }
  | { t: "confirm"; action: Card }
  | { t: "notice"; v: string }
  | { t: "error"; message: string }
  | { t: "done" };

const MAX = 4000;
const STATUS: Record<string, string> = { executed: "Done", declined: "Cancelled", expired: "Expired — ask again", failed: "That didn't work" };
let seq = 0;
const key = () => `m${++seq}`;

async function readStream(res: Response, onEvent: (e: Ev) => void) {
  if (!res.ok || !res.body) {
    let message = "Something went wrong. Please try again.";
    try { const j = await res.json(); if (j?.error) message = j.error; } catch { /* keep the generic message */ }
    onEvent({ t: "error", message });
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try { onEvent(JSON.parse(line) as Ev); } catch { /* ignore a broken line */ }
    }
  }
}

export function ChatClient({ role, previewing, starters, initialConversations, pinned, spend }: { role: "admin" | "visitor"; previewing: boolean; starters: string[]; initialConversations: Conv[]; pinned: { id: number; title: string }[]; spend: { text: string; exceeded: boolean } | null }) {
  const [convs, setConvs] = useState<Conv[]>(initialConversations);
  const [convId, setConvId] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [pins, setPins] = useState(pinned);
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const convRef = useRef<number | null>(null);

  useEffect(() => { convRef.current = convId; }, [convId]);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  const refreshList = useCallback(async () => {
    try {
      const r = await fetch("/api/ask/conversations", { cache: "no-store" });
      if (r.ok) setConvs((await r.json()).conversations);
    } catch { /* the list is a convenience */ }
  }, []);

  const load = useCallback(async (id: number) => {
    const r = await fetch(`/api/ask/conversations/${id}`, { cache: "no-store" });
    if (!r.ok) return false;
    const v = await r.json();
    setConvId(v.id);
    setMsgs(v.messages.map((m: { role: "user" | "assistant"; parts: Part[]; pinned?: number }) => ({ key: key(), role: m.role, parts: m.parts, pinned: m.pinned })));
    stick.current = true;
    return true;
  }, []);

  /** Fold one stream event into the last assistant message. */
  const apply = useCallback((e: Ev) => {
    if (e.t === "conversation") { setConvId(e.id); convRef.current = e.id; return; }
    if (e.t === "error") { setErr(e.message); return; }
    if (e.t === "notice") { setMsgs((m) => { const c = [...m]; const last = c[c.length - 1]; if (last?.role === "assistant") c[c.length - 1] = { ...last, parts: [...last.parts, { type: "text", text: `_${e.v}_` }] }; return c; }); return; }
    if (e.t === "done") return;
    setMsgs((m) => {
      const c = [...m];
      let last = c[c.length - 1];
      if (!last || last.role !== "assistant") { last = { key: key(), role: "assistant", parts: [] }; c.push(last); }
      const parts = [...last.parts];
      if (e.t === "text") {
        const tail = parts[parts.length - 1];
        if (tail?.type === "text") parts[parts.length - 1] = { type: "text", text: tail.text + e.v };
        else parts.push({ type: "text", text: e.v });
      } else if (e.t === "tool") parts.push({ type: "tool", name: e.name, label: e.label });
      else if (e.t === "confirm") parts.push({ type: "confirm", action: e.action });
      c[c.length - 1] = { ...last, parts };
      return c;
    });
  }, []);

  const send = async (raw: string) => {
    const message = raw.trim();
    if (!message || busy || previewing) return;
    if (message.length > MAX) { setErr(`That's a bit long. Please keep it under ${MAX} characters.`); return; }
    setErr(null); setBusy(true); stick.current = true;
    setMsgs((m) => [...m, { key: key(), role: "user", parts: [{ type: "text", text: message }], pinned: pins.length || undefined }, { key: key(), role: "assistant", parts: [] }]);
    setText("");
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, conversationId: convRef.current, pinnedNoteIds: pins.map((p) => p.id) }) });
      await readStream(res, apply);
    } catch { setErr("The connection dropped. Please try again."); }
    setMsgs((m) => m.filter((x, i) => !(i === m.length - 1 && x.role === "assistant" && x.parts.length === 0)));
    setBusy(false);
    void refreshList();
    box.current?.focus();
  };

  const decide = async (id: string, decision: "confirm" | "decline") => {
    if (busy) return;
    setErr(null); setBusy(true); stick.current = true;
    setMsgs((m) => [...m, { key: key(), role: "assistant", parts: [] }]);
    try {
      const res = await fetch(`/api/ask/actions/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }) });
      await readStream(res, apply);
    } catch { setErr("The connection dropped. Please check before trying again."); }
    // Reload so every card shows what really happened (done, cancelled, expired).
    if (convRef.current) await load(convRef.current);
    setBusy(false);
    void refreshList();
  };

  const fresh = () => { setConvId(null); convRef.current = null; setMsgs([]); setErr(null); setDrawer(false); box.current?.focus(); };
  const open = async (id: number) => { setDrawer(false); setErr(null); if (!(await load(id))) setErr("That chat is gone."); };
  const remove = async (id: number) => {
    if (!window.confirm("Delete this chat?")) return;
    await fetch(`/api/ask/conversations/${id}`, { method: "DELETE" });
    if (convId === id) fresh();
    void refreshList();
  };

  const empty = msgs.length === 0;
  const list = (
    <nav aria-label="Your chats" className="flex h-full flex-col">
      <button type="button" className="btn btn-primary mb-3 w-full" onClick={fresh} data-testid="new-chat"><MessageSquarePlus size={16} aria-hidden /> New chat</button>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto" data-testid="conversation-list">
        {convs.length === 0 && <li className="px-2 text-sm text-muted">No chats yet.</li>}
        {convs.map((c) => (
          <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === convId ? "bg-brand/10" : "hover:bg-[#f3eadb]"}`}>
            <button type="button" className="min-w-0 flex-1 truncate px-2 py-2 text-left text-sm" onClick={() => void open(c.id)} aria-current={c.id === convId ? "true" : undefined}>{c.title}</button>
            <button type="button" className="p-2 text-muted hover:text-danger" aria-label={`Delete chat ${c.title}`} onClick={() => void remove(c.id)}><Trash2 size={14} aria-hidden /></button>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-15rem)] min-h-[24rem] max-w-5xl gap-4 lg:h-[calc(100dvh-11rem)]" data-testid="ask-page">
      <aside className="card hidden w-60 shrink-0 p-3 lg:block">{list}</aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div role="dialog" aria-label="Your chats" className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-card p-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="mb-2 flex items-center gap-1 text-sm text-muted" onClick={() => setDrawer(false)}><X size={16} aria-hidden /> Close</button>
            <div className="h-[calc(100%-2rem)]">{list}</div>
          </div>
        </div>
      )}

      <section className="card flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="Chat">
        <header className="flex items-center gap-2 border-b border-line px-3 py-2">
          <button type="button" className="btn btn-sm lg:hidden" onClick={() => setDrawer(true)} aria-label="Your chats" data-testid="open-chats"><Menu size={16} aria-hidden /> Chats</button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-walnut">Ask the house</h1>
          {spend && <span className={`hidden text-xs sm:inline ${spend.exceeded ? "text-danger" : "text-muted"}`} data-testid="chat-spend">{spend.text}</span>}
        </header>

        <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-4" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} role="log" aria-live="polite" aria-label="Conversation" data-testid="chat-log">
          {empty && (
            <div className="mx-auto max-w-md space-y-3 py-6 text-center">
              <p className="text-sm text-muted">{role === "admin" ? "I can look things up and make changes around the house. I always ask before changing anything." : "Ask about the house, who's around, games, or your stays. I'll check with you before sending any request."}</p>
              <div className="flex flex-wrap justify-center gap-2" data-testid="starters">
                {starters.map((s) => <button key={s} type="button" className="rounded-full border border-line bg-card px-3 py-1.5 text-sm hover:bg-[#f3eadb]" disabled={busy || previewing} onClick={() => void send(s)}>{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m) => (
            <div key={m.key} className={m.role === "user" ? "flex justify-end" : "flex justify-start"} data-testid={`msg-${m.role}`}>
              <div className={`max-w-[92%] space-y-2 rounded-2xl px-3.5 py-2.5 text-sm ${m.role === "user" ? "bg-brand text-white" : "border border-line bg-[#fffaf0]"}`}>
                {m.pinned ? <p className="text-xs opacity-80">With {m.pinned} pinned note{m.pinned === 1 ? "" : "s"}</p> : null}
                {m.parts.map((p, i) =>
                  p.type === "text" ? (m.role === "user" ? <p key={i} className="whitespace-pre-wrap break-words">{p.text}</p> : <Markdown key={i} source={p.text} />)
                  : p.type === "tool" ? <p key={i} className="text-xs text-muted" data-testid="tool-chip">🔎 {p.label ?? "Looking something up"}</p>
                  : <ConfirmCard key={i} card={p.action} busy={busy} onDecide={decide} />,
                )}
                {m.role === "assistant" && role === "admin" && !busy && m.parts.some((p) => p.type === "text") && !m.parts.some((p) => p.type === "confirm" && p.action.status === "pending") && (
                  <div className="pt-1">
                    <button type="button" className="text-xs font-medium text-brand hover:underline disabled:text-muted" disabled={saved[m.key]} data-testid="save-as-note" onClick={async () => {
                      const body = m.parts.filter((p): p is Extract<Part, { type: "text" }> => p.type === "text").map((p) => p.text).join("\n\n");
                      const r = await saveAnswerAsNote(body);
                      if (r.ok) setSaved((s) => ({ ...s, [m.key]: true })); else setErr(r.error);
                    }}>{saved[m.key] ? "Saved to Brain (admins only)" : "Save as note"}</button>
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && msgs[msgs.length - 1]?.parts.length === 0 && <p className="text-sm text-muted" data-testid="thinking">Thinking…</p>}
        </div>

        <div className="border-t border-line p-3">
          {err && <p role="alert" className="mb-2 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger" data-testid="chat-error">{err}</p>}
          {previewing && <p className="mb-2 text-sm text-muted">Chat is switched off while you preview someone else&apos;s view.</p>}
          {pins.length > 0 && (
            <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs" data-testid="pinned-notes">
              {pins.map((p) => <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-plum/10 px-2 py-0.5 text-plum">📌 {p.title}<button type="button" aria-label={`Unpin ${p.title}`} onClick={() => setPins((x) => x.filter((y) => y.id !== p.id))}><X size={12} aria-hidden /></button></span>)}
            </p>
          )}
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
            <label className="min-w-0 flex-1">
              <span className="sr-only">Your message</span>
              <textarea ref={box} className="input max-h-40 min-h-11 resize-none" rows={1} value={text} maxLength={MAX} placeholder="Ask a question…" disabled={previewing}
                onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`; }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} data-testid="chat-input" />
            </label>
            <button className="btn btn-primary" disabled={busy || !text.trim() || previewing} data-testid="chat-send">Send</button>
          </form>
          {spend && <p className={`mt-2 text-xs sm:hidden ${spend.exceeded ? "text-danger" : "text-muted"}`}>{spend.text}</p>}
        </div>
      </section>
    </div>
  );
}

function ConfirmCard({ card, busy, onDecide }: { card: Card; busy: boolean; onDecide: (id: string, d: "confirm" | "decline") => void }) {
  const pending = card.status === "pending";
  return (
    <div className="rounded-xl border border-amber/50 bg-amber/10 p-3" data-testid="confirm-card" data-status={card.status}>
      <p className="text-xs font-semibold uppercase tracking-wide text-walnut">{pending ? "Please confirm" : STATUS[card.status] ?? card.status}</p>
      <p className="mt-1 break-words text-sm">{card.summary}</p>
      {pending && (
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => onDecide(card.id, "confirm")} data-testid="confirm-yes">Confirm</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onDecide(card.id, "decline")} data-testid="confirm-no">Cancel</button>
        </div>
      )}
    </div>
  );
}
