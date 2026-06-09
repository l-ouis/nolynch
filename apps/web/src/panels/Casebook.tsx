import { useEffect, useRef } from "react";
import { type CasebookData } from "../workspace";
import { FeedRow } from "./FeedRow";

/**
 * A casebook: freeform notes plus a chronological list of evidence pinned from
 * the table. Evidence rows render through the same {@link FeedRow} as the thread.
 * Dropping is handled by the room's pointer-drag (which detects this element via
 * `data-cbid`); `active` highlights it while a row hovers over it. To share it,
 * drag the casebook by its window title bar over the chat.
 *
 * An imported casebook (one with an `author` — pulled from a shared message) is
 * locked: its notes are read-only, preserving the original author's text.
 */
export function Casebook({
  cbid,
  data,
  nameOf,
  active,
  onSetNotes,
  onRemoveEvidence,
}: {
  cbid: string;
  data: CasebookData;
  nameOf: (id: string) => string;
  active: boolean;
  onSetNotes: (notes: string) => void;
  onRemoveEvidence: (eid: string) => void;
}) {
  const locked = !!data.author;
  const notesRef = useRef<HTMLTextAreaElement>(null);

  // Grow the notes to fit their content instead of scrolling internally.
  useEffect(() => {
    const ta = notesRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [data.notes]);

  return (
    <div className={`casebook ${active ? "drop-over" : ""}`} data-cbid={cbid}>
      <textarea
        ref={notesRef}
        className="pad-notes"
        value={data.notes}
        onChange={(e) => onSetNotes(e.target.value)}
        placeholder={locked ? "" : "Case notes…"}
        readOnly={locked}
        spellCheck={false}
        rows={1}
      />
      <div className="evidence">
        <div className="evidence-head">
          <span>Evidence · {data.evidence.length}</span>
        </div>
        {data.evidence.length === 0 ? (
          <p className="muted small">Drag a line from the Table here to file it.</p>
        ) : (
          data.evidence.map((pe) => (
            <FeedRow
              key={pe.eid}
              item={pe.item}
              nameOf={nameOf}
              trailing={
                locked ? undefined : (
                  <button className="row-x" title="remove" onClick={() => onRemoveEvidence(pe.eid)}>
                    ✕
                  </button>
                )
              }
            />
          ))
        )}
      </div>
    </div>
  );
}
