import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { WinState } from "../workspace";

/**
 * A draggable, resizable window. Dragging is pointer-driven (the window follows
 * the cursor in real time and lifts off the desk). Resize via the bottom-right
 * grip; click anywhere to bring to front. Casebooks pass `onClose` to get a ✕.
 */
export function FloatingWindow({
  id,
  title,
  win,
  scale,
  onFocus,
  onChange,
  onToggle,
  onClose,
  onShareHover,
  onShareDrop,
  children,
}: {
  id: string;
  title: string;
  win: WinState;
  /** Current canvas zoom, so screen deltas map to world deltas. */
  scale: number;
  onFocus: (id: string) => void;
  onChange: (id: string, patch: Partial<WinState>) => void;
  onToggle: (id: string) => void;
  onClose?: () => void;
  /** When set (casebooks), dragging the title bar over the chat shares it:
   *  `onShareHover(over, x, y)` fires while dragging (with the cursor position so
   *  the room can show a chip ghost), `onShareDrop` on release over the chat. */
  onShareHover?: (over: boolean, x: number, y: number) => void;
  onShareDrop?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);

  function beginDrag(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest(".win-ctrls")) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = win.x;
    const oy = win.y;
    const parentW = ref.current?.parentElement?.clientWidth ?? 9999;
    setDragging(true); // `.win.dragging` is pointer-events:none, so the cursor
    // sees the chat beneath the window while it's being dragged.
    const shareable = !!onShareDrop;
    const overChatAt = (cx: number, cy: number) =>
      !!document.elementFromPoint(cx, cy)?.closest("[data-chatdrop]");
    const move = (ev: PointerEvent) => {
      if (shareable && overChatAt(ev.clientX, ev.clientY)) {
        // Over the chat: the window "becomes" a [casebook] chip — it reappears at
        // home while a chip ghost follows the cursor (rendered by the room).
        onChange(id, { x: ox, y: oy });
        onShareHover?.(true, ev.clientX, ev.clientY);
      } else {
        const x = Math.min(Math.max(0, ox + (ev.clientX - sx) / scale), parentW - 48);
        const y = Math.max(0, oy + (ev.clientY - sy) / scale);
        onChange(id, { x, y });
        if (shareable) onShareHover?.(false, ev.clientX, ev.clientY);
      }
    };
    const up = (ev: PointerEvent) => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (shareable) {
        onShareHover?.(false, ev.clientX, ev.clientY);
        if (overChatAt(ev.clientX, ev.clientY)) {
          onShareDrop?.();
          onChange(id, { x: ox, y: oy }); // already home; sharing is a copy
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function beginResize(e: ReactPointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const ow = win.w;
    const oh = win.h;
    setResizing(true);
    const move = (ev: PointerEvent) => {
      onChange(id, {
        w: Math.max(240, ow + (ev.clientX - sx) / scale),
        h: Math.max(140, oh + (ev.clientY - sy) / scale),
      });
    };
    const up = () => {
      setResizing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <section
      ref={ref}
      className={`win ${dragging ? "dragging" : ""} ${resizing ? "resizing" : ""} ${win.collapsed ? "collapsed" : ""}`}
      style={{ left: win.x, top: win.y, width: win.w, height: win.collapsed ? undefined : win.h, zIndex: win.z }}
      onPointerDown={() => onFocus(id)}
    >
      <header className="win-head" onPointerDown={beginDrag}>
        <h3>{title}</h3>
        <div className="win-ctrls">
          <button
            title={win.collapsed ? "expand" : "collapse"}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onToggle(id)}
          >
            <span className="chev" aria-hidden>
              ⌄
            </span>
          </button>
          {onClose && (
            <button
              className="win-close"
              title="close"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onClose}
            >
              ✕
            </button>
          )}
        </div>
      </header>
      {!win.collapsed && <div className="win-body">{children}</div>}
      {!win.collapsed && <div className="win-resize" onPointerDown={beginResize} aria-hidden />}
    </section>
  );
}
