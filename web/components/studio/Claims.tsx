import { useEffect, useState } from "react";
import type { Claim, GlossedPassage } from "../../api";

export type PassageLoader = (id: number) => Promise<GlossedPassage>;

function Passages({ ids, load }: { ids: number[]; load: PassageLoader }) {
  const [rows, setRows] = useState<(GlossedPassage | { id: number; error: string })[] | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all(ids.map((id) => load(id).catch((e: Error) => ({ id, error: e.message })))).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [ids.join(",")]);
  if (rows === null) return <p className="faint">Loading passages…</p>;
  return (
    <ul className="claim-passages">
      {rows.map((p) => (
        <li key={p.id}>
          <span className="tag">P{p.id}</span>
          {"error" in p ? (
            <p className="problem">{p.error}</p>
          ) : (
            <div>
              {p.section && <div className="faint">{p.section}</div>}
              <p>{p.text}</p>
              {p.gloss && <p className="gloss"><span className="faint">English: </span>{p.gloss}</p>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Claims({ claims, load, onKeep, keepDisabled }: { claims: Claim[]; load: PassageLoader; onKeep?: (i: number) => void; keepDisabled?: boolean }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  if (!claims.length) return null;
  const toggle = (i: number) => setOpen((o) => {
    const next = new Set(o);
    if (!next.delete(i)) next.add(i);
    return next;
  });
  return (
    <ul className="claims">
      {claims.map((c, i) => (
        <li key={i} className={c.status}>
          <div className="row">
            <button type="button" className="quiet claim-toggle" aria-expanded={open.has(i)} disabled={!c.passageIds.length} onClick={() => toggle(i)}>
              <span aria-hidden="true">{open.has(i) ? "▾" : "▸"}</span> {c.text}
            </button>
            {c.status === "kept" && <span className="tag">Kept anyway</span>}
            {!c.passageIds.length && <span className="faint">no source linked</span>}
          </div>
          {c.status === "flagged" && (
            <div className="row flag">
              <span>{c.reason ?? "Not traced to a source."}</span>
              {onKeep && <button type="button" disabled={keepDisabled} onClick={() => onKeep(i)}>Keep anyway</button>}
            </div>
          )}
          {open.has(i) && <Passages ids={c.passageIds} load={load} />}
        </li>
      ))}
    </ul>
  );
}
