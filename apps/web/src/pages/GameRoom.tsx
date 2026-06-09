import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Link, useParams } from "react-router-dom";
import { useGame } from "../useGame";
import { useAuth } from "../auth";
import { useCountdown, useRoles } from "../hooks";
import {
  useWorkspace,
  WORLD_W,
  WORLD_H,
  encodeCasebooks,
  decodeCasebooks,
  type FeedItemData,
  type CasebookData,
} from "../workspace";
import { FloatingWindow } from "../panels/FloatingWindow";
import { Casebook } from "../panels/Casebook";
import { FeedRow, renderableEvent } from "../panels/FeedRow";
import { ContextMenu } from "../panels/ContextMenu";
import type { ChatMessage, GameView, PlayerView } from "../types";

const PANEL_TITLES: Record<string, string> = { thread: "Table", role: "Dossier", players: "Suspects" };

/* --- bounded pan/zoom of the world ---------------------------------------- */

interface View {
  scale: number;
  tx: number;
  ty: number;
}

/** What a pointer-drag is carrying: a row to pin, or a casebook to drop. */
type DragPayload = { kind: "pin"; item: FeedItemData } | { kind: "casebook"; data: CasebookData };
const MAX_SCALE = 1.6;
const minScale = (vpW: number, vpH: number) => Math.max(vpW / WORLD_W, vpH / WORLD_H, 0.15);
const clampScale = (s: number, vpW: number, vpH: number) =>
  Math.min(MAX_SCALE, Math.max(minScale(vpW, vpH), s));

/** Clamp translation so you can't pan beyond the world (scale assumed in range). */
function clampView(v: View, vpW: number, vpH: number): View {
  const scale = clampScale(v.scale, vpW, vpH);
  const tx = Math.min(0, Math.max(vpW - WORLD_W * scale, v.tx));
  const ty = Math.min(0, Math.max(vpH - WORLD_H * scale, v.ty));
  return { scale, tx, ty };
}
function centeredView(vpW: number, vpH: number): View {
  const scale = clampScale(1, vpW, vpH);
  return clampView({ scale, tx: vpW / 2 - (WORLD_W / 2) * scale, ty: vpH / 2 - (WORLD_H / 2) * scale }, vpW, vpH);
}
/** Zoom toward a screen point so the world under the cursor stays put. Scale is
 *  clamped *first*, then the translation is derived from the clamped scale — so
 *  hitting the zoom cap doesn't jump the camera. */
function zoomAt(v: View, cx: number, cy: number, deltaY: number, vpW: number, vpH: number): View {
  const ns = clampScale(v.scale * Math.exp(-deltaY * 0.0015), vpW, vpH);
  const wx = (cx - v.tx) / v.scale;
  const wy = (cy - v.ty) / v.scale;
  return clampView({ scale: ns, tx: cx - wx * ns, ty: cy - wy * ns }, vpW, vpH);
}

export function GameRoom() {
  const { id = "" } = useParams();
  const { user, logout } = useAuth();
  const roles = useRoles();
  const { view, meta, channels, events, chat, error, loading, actions } = useGame(id);
  const countdown = useCountdown(meta?.phaseEndsAt ?? null);
  const ws = useWorkspace(id);

  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => setSelected(null), [view?.phase, view?.day]);

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  // Casebooks dropped on the chat are added to the composer (which can hold
  // several). While a casebook window hovers the chat it "becomes" a chip ghost.
  const composerRef = useRef<ComposerHandle | null>(null);
  const [shareGhost, setShareGhost] = useState<{ x: number; y: number; count: number } | null>(null);

  // Bounded pan/zoom of the world ("cam" to avoid clashing with the game view).
  const [cam, setCam] = useState<View>(() => centeredView(window.innerWidth, window.innerHeight));
  const [panning, setPanning] = useState(false);
  const attachRoom = useCallback((node: HTMLDivElement | null) => {
    if (!node || (node as unknown as { _wheel?: boolean })._wheel) return;
    (node as unknown as { _wheel?: boolean })._wheel = true;
    node.addEventListener(
      "wheel",
      (e: WheelEvent) => {
        // If the cursor is over scrollable window content, let it scroll instead
        // of zooming the whole canvas.
        let el = e.target as HTMLElement | null;
        while (el && el !== node) {
          if (el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return;
          el = el.parentElement;
        }
        e.preventDefault();
        setCam((v) => zoomAt(v, e.clientX, e.clientY, e.deltaY, window.innerWidth, window.innerHeight));
      },
      { passive: false },
    );
  }, []);

  // Pointer-driven drag with a visible floating ghost. A row pins into a
  // casebook; a casebook can be shared into the chat, merged into another
  // casebook, or dropped on the canvas to open a copy.
  const [drag, setDrag] = useState<{
    payload: DragPayload;
    x: number;
    y: number;
    over: { cb: string | null; chat: boolean };
  } | null>(null);
  const startDrag = (payload: DragPayload, e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    const cam0 = cam;
    const dropAt = (cx: number, cy: number) => {
      const el = document.elementFromPoint(cx, cy);
      return {
        cb: (el?.closest("[data-cbid]") as HTMLElement | null)?.dataset.cbid ?? null,
        chat: !!el?.closest("[data-chatdrop]"),
      };
    };
    setDrag({ payload, x: e.clientX, y: e.clientY, over: dropAt(e.clientX, e.clientY) });
    const move = (ev: PointerEvent) =>
      setDrag({ payload, x: ev.clientX, y: ev.clientY, over: dropAt(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const { cb, chat } = dropAt(ev.clientX, ev.clientY);
      if (payload.kind === "pin") {
        if (cb) ws.addEvidence(cb, payload.item);
      } else if (cb) {
        // Merge the casebook's evidence into the target casebook.
        payload.data.evidence.forEach((pe) => ws.addEvidence(cb, pe.item));
      } else if (chat) {
        // Drop on the chat → add it to the composer (stays on your canvas).
        composerRef.current?.addCasebook(payload.data);
      } else {
        // Drop on empty canvas → open a copy at world coords.
        const wx = (ev.clientX - cam0.tx) / cam0.scale;
        const wy = (ev.clientY - cam0.ty) / cam0.scale;
        ws.addCasebookWith(Math.max(0, wx - 20), Math.max(0, wy - 10), payload.data);
      }
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (loading || !view || !meta) return <div className="center muted">{error ?? "loading game…"}</div>;

  const you = view.you;
  const nameOf = (seatId: string) =>
    seatId === "nolynch" ? "No-lynch" : view.players.find((p) => p.id === seatId)?.name ?? "someone";

  const phaseLabel =
    view.phase === "lobby"
      ? "Lobby"
      : view.phase === "ended"
        ? "Game over"
        : `${view.phase === "day" ? "Day" : "Night"} ${view.day}`;

  function onSeatClick(p: PlayerView) {
    if (!you || !you.alive || !p.alive) return;
    if (view!.phase === "night" && !you.nightActionId) return;
    if (view!.phase !== "day" && view!.phase !== "night") return;
    setSelected((s) => (s === p.id ? null : p.id));
  }

  // The channel a casebook share posts to (the first one the player may post in).
  const postPred = canPost(view);

  const nodes: Record<string, ReactNode> = {
    thread: (
      <Thread
        channels={channels}
        chat={chat}
        events={events}
        nameOf={nameOf}
        canPost={postPred}
        onSend={actions.sendChat}
        onStartDrag={startDrag}
        dropActive={!!shareGhost || (!!drag && drag.payload.kind === "casebook" && drag.over.chat)}
        composerRef={composerRef}
        onSendCasebooks={(channel, caption, books) => {
          const authored = books.map((b) => ({ ...b, author: b.author ?? user?.username }));
          actions.sendChat(channel, encodeCasebooks(caption, authored));
        }}
      />
    ),
    role: <RolePanel view={view} roleDescription={you?.roleId ? roles[you.roleId]?.description : undefined} />,
    players: (
      <PlayerRail
        view={view}
        roles={roles}
        selected={selected}
        setSelected={setSelected}
        onSeatClick={onSeatClick}
        nameOf={nameOf}
        actions={actions}
      />
    ),
  };

  const winIds = Object.keys(ws.windows);

  function onContextMenu(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest("input, textarea")) return; // keep native menu in fields
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  }

  function spawnCasebook(at: { x: number; y: number }) {
    // Screen → world coordinates so the casebook lands under the cursor.
    const wx = (at.x - cam.tx) / cam.scale;
    const wy = (at.y - cam.ty) / cam.scale;
    ws.addCasebook(Math.max(0, wx - 20), Math.max(0, wy - 10));
  }

  function resetDesk() {
    ws.reset();
    setCam(centeredView(window.innerWidth, window.innerHeight));
  }

  function beginPan(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest(".win, .desk-center, .ctx-menu")) return;
    e.preventDefault();
    // We preventDefault (to avoid text selection while panning), which also
    // suppresses the browser's normal click-to-deselect — so clear it ourselves.
    window.getSelection()?.removeAllRanges();
    // Track incremental deltas against the *current* camera, so zooming with the
    // wheel mid-pan is preserved (the wheel updates cam; the next pan step adds
    // to that instead of snapping back to a pan-start snapshot).
    let lastX = e.clientX;
    let lastY = e.clientY;
    setPanning(true);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      setCam((v) => clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }, window.innerWidth, window.innerHeight));
    };
    const up = () => {
      setPanning(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="room" ref={attachRoom} onContextMenu={onContextMenu}>
      <div
        className={`desk ${panning ? "panning" : ""}`}
        style={{
          width: WORLD_W,
          height: WORLD_H,
          transform: `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.scale})`,
          transformOrigin: "0 0",
        }}
        onPointerDown={beginPan}
      >
        <div className="desk-center" style={{ left: WORLD_W / 2, top: WORLD_H / 2 }}>
          <Link to="/" className="center-brand">
            no<span>lynch</span>
          </Link>
          <h1 className="center-title">{meta.name}</h1>
          <div className="center-status">
            <span className="phase-name">{phaseLabel}</span>
            {view.phase !== "lobby" && view.phase !== "ended" && <span className="countdown">{countdown}</span>}
          </div>
          {view.phase === "ended" && <WinnerBanner winner={view.winner} />}
          {view.phase === "lobby" && <LobbyControls view={view} user={user?.username} actions={actions} />}
          {error && <div className="error">{error}</div>}
          <div className="center-links">
            <Link to="/">← lobby</Link>
            <button className="link" onClick={() => setMenu({ x: window.innerWidth / 2 - 40, y: window.innerHeight / 2 })}>
              + casebook
            </button>
            <button className="link" onClick={resetDesk}>
              reset desk
            </button>
            <button className="link" onClick={logout}>
              log out
            </button>
          </div>
        </div>

        {winIds.map((wid) => {
          const isCasebook = wid in ws.casebooks;
          return (
            <FloatingWindow
              key={wid}
              id={wid}
              title={
                isCasebook
                  ? ws.casebooks[wid]!.author
                    ? `${ws.casebooks[wid]!.author}'s casebook`
                    : "Casebook"
                  : (PANEL_TITLES[wid] ?? wid)
              }
              win={ws.windows[wid]!}
              scale={cam.scale}
              onFocus={ws.focus}
              onChange={ws.update}
              onToggle={ws.toggleCollapse}
              onClose={isCasebook ? () => ws.removeCasebook(wid) : undefined}
              onShareHover={
                isCasebook
                  ? (over, x, y) => setShareGhost(over ? { x, y, count: ws.casebooks[wid]!.evidence.length } : null)
                  : undefined
              }
              onShareDrop={isCasebook ? () => composerRef.current?.addCasebook(ws.casebooks[wid]!) : undefined}
            >
              {isCasebook ? (
                <Casebook
                  cbid={wid}
                  data={ws.casebooks[wid]!}
                  nameOf={nameOf}
                  active={drag?.over.cb === wid}
                  onSetNotes={(n) => ws.setNotes(wid, n)}
                  onRemoveEvidence={(eid) => ws.removeEvidence(wid, eid)}
                />
              ) : (
                nodes[wid]
              )}
            </FloatingWindow>
          );
        })}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "New casebook", onClick: () => spawnCasebook(menu) },
            { label: "Reset desk", onClick: resetDesk, danger: true },
          ]}
        />
      )}

      {drag && (
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 6 }}>
          {drag.payload.kind === "pin" ? (
            <FeedRow item={drag.payload.item} nameOf={nameOf} />
          ) : (
            <div className="cb-ghost-chip">[casebook · {drag.payload.data.evidence.length}]</div>
          )}
        </div>
      )}

      {shareGhost && (
        <div className="drag-ghost" style={{ left: shareGhost.x + 12, top: shareGhost.y + 6 }}>
          <div className="cb-ghost-chip">[casebook · {shareGhost.count}]</div>
        </div>
      )}
    </div>
  );
}

function WinnerBanner({ winner }: { winner: GameView["winner"] }) {
  const text = winner === "town" ? "The Town prevails" : winner === "mafia" ? "The Mafia wins" : "Game over";
  return <div className={`winner-banner ${winner}`}>{text}</div>;
}

/* ---------------------------------------------------------------------------
 * Thread — chat + game events merged into one chronological feed.
 * ------------------------------------------------------------------------- */

interface FeedItem {
  key: string;
  data: FeedItemData;
}

function Thread({
  channels,
  chat,
  events,
  nameOf,
  canPost,
  onSend,
  onStartDrag,
  dropActive,
  composerRef,
  onSendCasebooks,
}: {
  channels: string[];
  chat: Record<string, ChatMessage[]>;
  events: import("../types").GameEvent[];
  nameOf: (id: string) => string;
  canPost: (channel: string) => boolean;
  onSend: (channel: string, body: string) => void;
  onStartDrag: (payload: DragPayload, e: ReactPointerEvent) => void;
  dropActive: boolean;
  composerRef: React.Ref<ComposerHandle>;
  onSendCasebooks: (channel: string, caption: string, books: CasebookData[]) => void;
}) {
  const [active, setActive] = useState(channels[0] ?? "day");
  const tab = channels.includes(active) ? active : (channels[0] ?? "day");
  const scrollRef = useRef<HTMLDivElement>(null);

  const items = useMemo<FeedItem[]>(() => {
    const evItems: FeedItem[] = events
      .filter(renderableEvent)
      .map((e, i) => ({ key: `e${i}`, data: { kind: "event", at: e.at ? Date.parse(e.at) : i, event: e } }));
    const msgs: FeedItem[] = (chat[tab] ?? []).map((m) => ({
      key: `m${m.id}`,
      data: { kind: "chat", at: Date.parse(m.createdAt), username: m.username, body: m.body },
    }));
    return [...evItems, ...msgs].sort((a, b) => a.data.at - b.data.at);
  }, [events, chat, tab]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length]);

  const postable = canPost(tab);

  return (
    <div className={`thread ${dropActive ? "chat-drop" : ""}`} data-chatdrop="1">
      {channels.length > 1 && (
        <div className="thread-tabs">
          {channels.map((c) => (
            <button key={c} className={c === tab ? "active" : ""} onClick={() => setActive(c)}>
              {c === "day" ? "Table" : c}
            </button>
          ))}
        </div>
      )}

      <div className="thread-feed" ref={scrollRef}>
        {items.length === 0 ? (
          <p className="muted center-empty">The thread is quiet. Say something to get it going.</p>
        ) : (
          items.map((it) => {
            // A chat message carrying a shared casebook renders as a draggable card.
            if (it.data.kind === "chat") {
              const shared = decodeCasebooks(it.data.body);
              if (shared)
                return (
                  <CasebookMessage
                    key={it.key}
                    username={it.data.username}
                    caption={shared.caption}
                    books={shared.books}
                    onStartBook={(book, e) => onStartDrag({ kind: "casebook", data: book }, e)}
                  />
                );
            }
            const isDivider = it.data.kind === "event" && it.data.event.type === "PhaseChanged";
            return (
              <FeedRow
                key={it.key}
                item={it.data}
                nameOf={nameOf}
                trailing={
                  isDivider ? undefined : (
                    <RowGrip onStart={(e) => onStartDrag({ kind: "pin", item: it.data }, e)} />
                  )
                }
              />
            );
          })
        )}
      </div>

      <Composer
        ref={composerRef}
        postable={postable}
        placeholder={postable ? `Message the ${tab === "day" ? "table" : tab}…` : "You can't post here right now"}
        onSubmitText={(text) => onSend(tab, text)}
        onSubmitCasebooks={(caption, books) => onSendCasebooks(tab, caption, books)}
      />
    </div>
  );
}

/** Where each attached casebook sits inside a composed message (one per book). */
const CHIP_TOKEN = "￼"; // U+FFFC OBJECT REPLACEMENT CHARACTER

export interface ComposerHandle {
  /** Append a `[casebook]` pill to the composer (multiple are allowed). */
  addCasebook: (data: CasebookData) => void;
}

/**
 * The chat composer is a contenteditable so attached casebooks live inside the
 * text as atomic `[casebook]` pills: type around them, and Backspace beside one
 * deletes that whole attachment. A message can carry several. On send, each
 * pill's position is preserved.
 */
const Composer = forwardRef<ComposerHandle, {
  postable: boolean;
  placeholder: string;
  onSubmitText: (text: string) => void;
  onSubmitCasebooks: (caption: string, books: CasebookData[]) => void;
}>(function Composer({ postable, placeholder, onSubmitText, onSubmitCasebooks }, ref) {
  const edRef = useRef<HTMLDivElement>(null);
  // Pill id -> its casebook data. Read back, in order, on send.
  const books = useRef<Map<string, CasebookData>>(new Map());

  useImperativeHandle(
    ref,
    () => ({
      addCasebook(data) {
        const ed = edRef.current;
        if (!ed) return;
        const id = Math.random().toString(36).slice(2, 9);
        books.current.set(id, data);
        const chip = document.createElement("span");
        chip.className = "cb-chip";
        chip.contentEditable = "false";
        chip.dataset.attachId = id;
        chip.textContent = `[casebook · ${data.evidence.length}]`;
        ed.appendChild(chip);
        ed.focus();
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      },
    }),
    [],
  );

  function serialize(): { caption: string; out: CasebookData[] } {
    const ed = edRef.current;
    if (!ed) return { caption: "", out: [] };
    let caption = "";
    const out: CasebookData[] = [];
    ed.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) caption += n.textContent ?? "";
      else if (n instanceof HTMLElement && n.classList.contains("cb-chip")) {
        const data = books.current.get(n.dataset.attachId ?? "");
        if (data) {
          caption += CHIP_TOKEN;
          out.push(data);
        }
      } else if (n instanceof HTMLElement) caption += n.textContent ?? "";
    });
    return { caption: caption.trim(), out };
  }

  function send() {
    if (!postable) return;
    const { caption, out } = serialize();
    if (out.length) onSubmitCasebooks(caption, out);
    else if (caption) onSubmitText(caption);
    else return;
    if (edRef.current) edRef.current.innerHTML = "";
    books.current.clear();
  }

  return (
    <div className="composer">
      <div
        ref={edRef}
        className="composer-input"
        contentEditable={postable}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <button className="primary" onClick={send} disabled={!postable}>
        Send
      </button>
    </div>
  );
});

/** The only draggable bit of a row — keeps row text selectable. Pointer-driven
 *  so the drag is visibly previewed by the room's floating ghost. */
function RowGrip({ onStart }: { onStart: (e: ReactPointerEvent) => void }) {
  return (
    <span className="row-grip" onPointerDown={onStart} title="drag to a casebook to pin" aria-hidden>
      ⠿
    </span>
  );
}

/** A chat message carrying one or more casebooks: text interleaved with inline
 *  [casebook] chips, each draggable onto your canvas to open a copy. */
function CasebookMessage({
  username,
  caption,
  books,
  onStartBook,
}: {
  username: string;
  caption: string;
  books: CasebookData[];
  onStartBook: (book: CasebookData, e: ReactPointerEvent) => void;
}) {
  // Each U+FFFC token marks where the i-th book's chip goes.
  const parts = (caption || "").split(CHIP_TOKEN);
  const nodes: ReactNode[] = [];
  const len = Math.max(parts.length, books.length + 1);
  for (let i = 0; i < len; i++) {
    if (parts[i]) nodes.push(<span key={`t${i}`}>{parts[i]}</span>);
    const book = books[i];
    if (book)
      nodes.push(
        <span
          key={`c${i}`}
          className="cb-chip"
          onPointerDown={(e) => onStartBook(book, e)}
          title="drag onto your canvas to open this casebook"
        >
          [casebook · {book.evidence.length}]
        </span>,
      );
  }
  return (
    <div className="feed-msg">
      <span className="who">{username}</span>
      <span className="body">{nodes}</span>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Dossier (role) + Suspects (players + vote/night controls)
 * ------------------------------------------------------------------------- */

function RolePanel({ view, roleDescription }: { view: GameView; roleDescription?: string }) {
  const you = view.you;
  if (!you) return <p className="muted small">You're observing this game.</p>;
  return (
    <div className={`role-panel ${you.alignment ?? ""}`}>
      <div className="role-head">
        <span className="role-name">{you.roleName ?? "Spectator"}</span>
        {you.alignment && <span className={`align ${you.alignment}`}>{you.alignment}</span>}
        {!you.alive && <span className="tag dead-tag">eliminated</span>}
      </div>
      {roleDescription && <p className="role-desc">{roleDescription}</p>}
    </div>
  );
}

function PlayerRail({
  view,
  roles,
  selected,
  setSelected,
  onSeatClick,
  nameOf,
  actions,
}: {
  view: GameView;
  roles: Record<string, { name: string }>;
  selected: string | null;
  setSelected: (s: string | null) => void;
  onSeatClick: (p: PlayerView) => void;
  nameOf: (id: string) => string;
  actions: ReturnType<typeof useGame>["actions"];
}) {
  const you = view.you;
  const interactive = !!you?.alive && (view.phase === "day" || view.phase === "night");
  const verb =
    you?.nightActionId === "kill" ? "Kill" : you?.nightActionId === "protect" ? "Protect" : "Investigate";

  function confirmVote() {
    if (selected) {
      void actions.vote(selected);
      setSelected(null);
    }
  }
  function confirmNight() {
    if (selected && you?.nightActionId) {
      void actions.submitNight(you.nightActionId, selected);
      setSelected(null);
    }
  }

  return (
    <div className="player-rail">
      <div className="rail-head">
        <span className="muted small">{view.players.filter((p) => p.alive).length} alive</span>
      </div>

      <ul className="seat-list">
        {view.players.map((p) => {
          const voted = you?.myVote === p.id;
          const count = view.voteCounts[p.id] ?? 0;
          const roleName = p.roleId ? roles[p.roleId]?.name : null;
          return (
            <li key={p.id}>
              <button
                className={[
                  "seat-row",
                  p.alive ? "alive" : "dead",
                  p.isYou ? "you" : "",
                  p.isFellowMafia ? "ally" : "",
                  selected === p.id ? "selected" : "",
                  voted ? "voted" : "",
                ].join(" ")}
                onClick={() => onSeatClick(p)}
                disabled={!interactive}
              >
                <span className="seat-name">
                  {p.name}
                  {p.isYou && <span className="tag you-tag">you</span>}
                  {p.isFellowMafia && <span className="tag mafia-tag">mafia</span>}
                  {roleName && <span className="tag role-tag">{roleName}</span>}
                  {!p.alive && <span className="tag dead-tag">dead</span>}
                </span>
                {view.phase === "day" && count > 0 && <span className="vote-count">{count}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {you?.alive && view.phase === "day" && (
        <div className="rail-action">
          {you.myVote && (
            <p className="muted small">
              Locked on <strong>{nameOf(you.myVote)}</strong>
              <button className="link" onClick={() => actions.clearVote()}>
                retract
              </button>
            </p>
          )}
          <button
            className={`ghost full ${selected === "nolynch" ? "selected" : ""}`}
            onClick={() => setSelected(selected === "nolynch" ? null : "nolynch")}
          >
            No-lynch
          </button>
          {selected && selected !== you.myVote ? (
            <button className="primary full" onClick={confirmVote}>
              ✓ Confirm vote: {nameOf(selected)}
            </button>
          ) : (
            !you.myVote && <p className="muted small">Tap a player, then confirm.</p>
          )}
        </div>
      )}

      {you?.alive && view.phase === "night" && you.nightActionId && (
        <div className="rail-action">
          <button className="primary full" disabled={!selected} onClick={confirmNight}>
            {selected ? `✓ Confirm: ${verb} ${nameOf(selected)}` : `Pick a target to ${verb.toLowerCase()}`}
          </button>
          <p className="muted small">Tap a player above, then confirm.</p>
        </div>
      )}
    </div>
  );
}

function LobbyControls({
  view,
  user,
  actions,
}: {
  view: GameView;
  user?: string;
  actions: ReturnType<typeof useGame>["actions"];
}) {
  const seated = view.players.some((p) => p.isYou);
  const canStart = view.players.length >= 5;
  const needed = Math.max(1, 5 - view.players.length);
  return (
    <section className="lobby-controls">
      <p className="muted">
        {view.players.length} seated · needs 5 to start. Share this page's URL to invite players — or fill the
        rest with bots.
      </p>
      <div className="row">
        {seated ? (
          <>
            <button className="primary" disabled={!canStart} onClick={() => actions.start()}>
              Start game
            </button>
            <button className="ghost" onClick={() => actions.leave()}>
              Leave
            </button>
          </>
        ) : (
          <button className="primary" onClick={() => actions.join()}>
            Join game
          </button>
        )}
        <button className="ghost" onClick={() => actions.fillBots(needed)}>
          Fill with bots
        </button>
      </div>
      {!user && <p className="muted small">Log in to join.</p>}
    </section>
  );
}

function canPost(view: GameView): (channel: string) => boolean {
  return (channel) => {
    const you = view.you;
    if (!you) return false;
    if (channel === "day") return you.alive && view.phase === "day";
    if (channel === "mafia") return you.alive && you.alignment === "mafia" && view.phase === "night";
    if (channel === "dead") return !you.alive;
    return false;
  };
}
