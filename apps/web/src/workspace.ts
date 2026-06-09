import { useCallback, useEffect, useState } from "react";
import type { GameEvent } from "./types";

/**
 * The per-game "workspace": window geometry for the fixed panels plus any number
 * of casebooks, and each casebook's contents. One source of truth, persisted per
 * game so a detective's desk — including the casebooks they spawned — survives
 * reloads.
 */

/** Drag payload MIME for pinning a feed row onto a casebook. */
export const EVIDENCE_MIME = "application/x-nolynch-evidence";

export interface WinState {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  collapsed: boolean;
}

/** A row of the table feed — shared shape for rendering and for pinning. */
export type FeedItemData =
  | { kind: "chat"; at: number; username: string; body: string }
  | { kind: "event"; at: number; event: GameEvent };

export interface PinnedItem {
  eid: string;
  item: FeedItemData;
}
export interface CasebookData {
  notes: string;
  evidence: PinnedItem[];
}

export const FIXED_WINDOWS = ["thread", "role", "players"] as const;

/** The pannable/zoomable world. Large enough for many casebooks in long games. */
export const WORLD_W = 5000;
export const WORLD_H = 3500;

interface Workspace {
  windows: Record<string, WinState>;
  casebooks: Record<string, CasebookData>;
}

function uid(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 9);
}

function defaultWorkspace(): Workspace {
  // Arrange around the world centre, leaving a gap in the middle for the title.
  const cx = WORLD_W / 2;
  const cy = WORLD_H / 2;
  const railW = 340;
  const cb = "cb_main";
  return {
    windows: {
      thread: { x: cx - 760, y: cy - 300, w: 560, h: 600, z: 1, collapsed: false },
      role: { x: cx + 220, y: cy - 300, w: railW, h: 152, z: 2, collapsed: false },
      players: { x: cx + 220, y: cy - 130, w: railW, h: 300, z: 3, collapsed: false },
      [cb]: { x: cx + 220, y: cy + 190, w: railW, h: 260, z: 4, collapsed: false },
    },
    casebooks: { [cb]: { notes: "", evidence: [] } },
  };
}

const key = (gameId: string) => `nolynch_ws_${gameId}`;

function load(gameId: string): Workspace {
  try {
    const raw = localStorage.getItem(key(gameId));
    if (raw) {
      const ws = JSON.parse(raw) as Workspace;
      if (ws.windows && ws.casebooks && FIXED_WINDOWS.every((p) => ws.windows[p])) return ws;
    }
  } catch {
    /* fall through */
  }
  return defaultWorkspace();
}

export function useWorkspace(gameId: string) {
  const [ws, setWs] = useState<Workspace>(() => load(gameId));

  useEffect(() => setWs(load(gameId)), [gameId]);
  useEffect(() => {
    localStorage.setItem(key(gameId), JSON.stringify(ws));
  }, [gameId, ws]);

  const focus = useCallback((id: string) => {
    setWs((s) => {
      if (!s.windows[id]) return s;
      const top = Math.max(...Object.values(s.windows).map((w) => w.z));
      if (s.windows[id].z === top) return s;
      return { ...s, windows: { ...s.windows, [id]: { ...s.windows[id], z: top + 1 } } };
    });
  }, []);

  const update = useCallback((id: string, patch: Partial<WinState>) => {
    setWs((s) =>
      s.windows[id] ? { ...s, windows: { ...s.windows, [id]: { ...s.windows[id], ...patch } } } : s,
    );
  }, []);

  const toggleCollapse = useCallback((id: string) => {
    setWs((s) =>
      s.windows[id]
        ? { ...s, windows: { ...s.windows, [id]: { ...s.windows[id], collapsed: !s.windows[id].collapsed } } }
        : s,
    );
  }, []);

  const addCasebook = useCallback((x: number, y: number) => {
    setWs((s) => {
      const id = uid("cb_");
      const top = Math.max(0, ...Object.values(s.windows).map((w) => w.z));
      return {
        windows: { ...s.windows, [id]: { x, y, w: 320, h: 300, z: top + 1, collapsed: false } },
        casebooks: { ...s.casebooks, [id]: { notes: "", evidence: [] } },
      };
    });
  }, []);

  const removeCasebook = useCallback((id: string) => {
    setWs((s) => {
      const windows = { ...s.windows };
      const casebooks = { ...s.casebooks };
      delete windows[id];
      delete casebooks[id];
      return { windows, casebooks };
    });
  }, []);

  const setNotes = useCallback((id: string, notes: string) => {
    setWs((s) =>
      s.casebooks[id] ? { ...s, casebooks: { ...s.casebooks, [id]: { ...s.casebooks[id], notes } } } : s,
    );
  }, []);

  const addEvidence = useCallback((id: string, item: FeedItemData) => {
    setWs((s) => {
      const cb = s.casebooks[id];
      if (!cb) return s;
      const sig = JSON.stringify(item);
      if (cb.evidence.some((e) => JSON.stringify(e.item) === sig)) return s; // dedup
      // Keep a casebook chronological by the source row's timestamp.
      const evidence = [...cb.evidence, { eid: uid("e_"), item }].sort((a, b) => a.item.at - b.item.at);
      return { ...s, casebooks: { ...s.casebooks, [id]: { ...cb, evidence } } };
    });
  }, []);

  const removeEvidence = useCallback((id: string, eid: string) => {
    setWs((s) => {
      const cb = s.casebooks[id];
      if (!cb) return s;
      return { ...s, casebooks: { ...s.casebooks, [id]: { ...cb, evidence: cb.evidence.filter((e) => e.eid !== eid) } } };
    });
  }, []);

  const reset = useCallback(() => setWs(defaultWorkspace()), []);

  return {
    windows: ws.windows,
    casebooks: ws.casebooks,
    focus,
    update,
    toggleCollapse,
    addCasebook,
    removeCasebook,
    setNotes,
    addEvidence,
    removeEvidence,
    reset,
  };
}
