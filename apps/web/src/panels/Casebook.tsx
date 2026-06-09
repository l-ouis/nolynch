import { type CasebookData } from "../workspace";
import { FeedRow } from "./FeedRow";

/**
 * A casebook: freeform notes plus a chronological list of evidence pinned from
 * the table. Evidence rows render through the same {@link FeedRow} as the thread.
 * Dropping is handled by the room's pointer-drag (which detects this element via
 * `data-cbid`); `active` highlights it while a row hovers over it.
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
  return (
    <div className={`casebook ${active ? "drop-over" : ""}`} data-cbid={cbid}>
      <textarea
        className="pad-notes"
        value={data.notes}
        onChange={(e) => onSetNotes(e.target.value)}
        placeholder="Case notes…"
        spellCheck={false}
      />
      <div className="evidence">
        <div className="evidence-head">Evidence · {data.evidence.length}</div>
        {data.evidence.length === 0 ? (
          <p className="muted small">Drag a line from the Table here to file it.</p>
        ) : (
          data.evidence.map((pe) => (
            <FeedRow
              key={pe.eid}
              item={pe.item}
              nameOf={nameOf}
              trailing={
                <button className="row-x" title="remove" onClick={() => onRemoveEvidence(pe.eid)}>
                  ✕
                </button>
              }
            />
          ))
        )}
      </div>
    </div>
  );
}
