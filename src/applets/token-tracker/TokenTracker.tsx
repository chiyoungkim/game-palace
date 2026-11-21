"use client";

import { FolderOpen, Settings } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { getSync } from "@/lib/applets/sync";
import { SyncPill } from "@/lib/applets/useAppletStore";
import { groupTokens, ungrouped } from "./model/grouping";
import { keyFor } from "./model/boards";
import { ActionBar } from "./components/ActionBar";
import { BoardsDialog } from "./components/BoardsDialog";
import { FeedbackProvider } from "./components/FeedbackProvider";
import { useToast } from "./components/feedback";
import { Graveyard } from "./components/Graveyard";
import { ManageDialog } from "./components/ManageDialog";
import { QuickCreate } from "./components/QuickCreate";
import { SettingsDialog } from "./components/SettingsDialog";
import { StackDialog } from "./components/StackDialog";
import { TokenCell } from "./components/TokenCell";
import { connectTracker, createTrackerStore } from "./store/tracker";
import type { Json } from "@/lib/applets/sync";

function Table() {
  const sync = getSync("token-tracker");
  const toast = useToast();
  const [store] = useState(() => createTrackerStore({
    writeBoard: (id, board) => sync.save(keyFor(id), board as unknown as Json),
    dropBoard: (id) => { sync.deleteKey(keyFor(id)).catch(() => toast.say("Couldn't delete that board on the server. It will come back after a reload.", "error")); },
  }));
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manageId, setManageId] = useState<string | null>(null);
  const [stackId, setStackId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => connectTracker(sync, store), [sync, store, attempt]);

  const ready = useStore(store, (s) => s.ready && s.boardReady);
  const loadError = useStore(store, (s) => s.loadError);
  const tokens = useStore(store, (s) => s.board.tokens);
  const settings = useStore(store, (s) => s.settings);
  const selection = useStore(store, (s) => s.selection);
  const boards = useStore(store, (s) => s.boards);
  const activeName = boards.boards.find((b) => b.id === boards.activeId)?.name ?? "Main";
  const groups = useMemo(() => (settings.autoStack ? groupTokens(tokens, settings.minStackSize) : ungrouped(tokens)), [tokens, settings.autoStack, settings.minStackSize]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const actions = store.getState();
  const openStack = useCallback((ids: string[]) => setStackId(ids[0]), []);

  if (loadError) {
    return (
      <div className="card space-y-3 p-6 text-center" role="alert">
        <p className="font-medium text-danger">Couldn&apos;t load your tokens.</p>
        <p className="text-sm text-muted">{loadError}</p>
        <button type="button" className="btn btn-primary min-h-11" onClick={() => { store.setState({ loadError: null }); setAttempt((a) => a + 1); }}>Try again</button>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-md:pb-14" data-testid="tracker" data-ready={ready}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn min-h-11" onClick={() => setBoardsOpen(true)} data-testid="boards-open"><FolderOpen className="size-4" aria-hidden /><span className="max-w-[40vw] truncate">{activeName}</span></button>
        <button type="button" className="btn min-h-11" onClick={() => setSettingsOpen(true)} data-testid="settings-open"><Settings className="size-4" aria-hidden />Settings</button>
        <span className="ml-auto"><SyncPill sync={sync} onError={(m) => toast.say(m, "error")} /></span>
      </div>

      {!ready ? (
        <p className="py-16 text-center text-sm text-muted" data-testid="loading">Loading your board…</p>
      ) : (
        <>
          <QuickCreate store={store} />
          <ActionBar store={store} />
          {tokens.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line py-12 text-center text-sm text-muted" data-testid="empty">No tokens yet. Tap a preset above to make some.</p>
          ) : (
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1" data-testid="grid">
              {groups.map((g) => (
                <TokenCell key={g.key} group={g} size={settings.cardSize} selected={g.tokens.every((t) => selected.has(t.id))}
                  onToggleSelect={actions.toggleSelection} onTap={actions.toggleTap} onOpenStack={openStack} onManage={setManageId} />
              ))}
            </div>
          )}
          <Graveyard store={store} />
        </>
      )}

      {boardsOpen && <BoardsDialog store={store} onClose={() => setBoardsOpen(false)} />}
      {settingsOpen && <SettingsDialog store={store} onClose={() => setSettingsOpen(false)} />}
      {manageId && <ManageDialog store={store} tokenId={manageId} onClose={() => setManageId(null)} />}
      {stackId && <StackDialog store={store} anchorId={stackId} onClose={() => setStackId(null)} onManage={setManageId} />}
    </div>
  );
}

export default function TokenTracker() {
  return <FeedbackProvider><Table /></FeedbackProvider>;
}
