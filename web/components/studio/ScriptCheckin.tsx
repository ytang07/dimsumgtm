import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type ProjectDetail, type Rule, type Slide, type SlideEdit } from "../../api";
import { NarrationReview } from "./NarrationReview";
import { ErrorNote } from "../common";
import type { PassageLoader } from "./Claims";
import { SlideRow, type FigureOption } from "./SlideRow";
import { cleanSlots, missingSlots, slotsFor } from "./slots";

type Row = { key: string; from: number | null; slide: Slide };
type Busy = "save" | "comment" | "approve" | "keep" | null;

const toRows = (slides: Slide[]): Row[] => slides.map((s) => ({ key: `s${s.n}`, from: s.n, slide: s }));
const editOf = (r: Row): SlideEdit => ({
  n: r.from,
  layout: r.slide.layout,
  slots: cleanSlots(r.slide.layout, r.slide.slots),
  figureImageId: r.slide.figureImageId,
  take: r.slide.take?.trim() || null,
  claims: r.slide.claims.map(({ text, kind, passageIds }) => ({ text, kind, passageIds })),
});
const contentOf = (s: Slide) => JSON.stringify([s.layout, s.slots, s.figureImageId, s.take]);
let nextKey = 0;

// Check-in 2: the script beside rough previews. Edits stay local until "Save edits".
export function ScriptCheckin(props: {
  project: ProjectDetail;
  images: FigureOption[];
  load: PassageLoader;
  onSlides: (slides: Slide[], changed: boolean, since: number) => void;
  onSavedRules: (rules: Rule[]) => void;
  onApproved: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const { project, images } = props;
  const [draft, setDraft] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  // Save problems show by the Save button, where you are when you press it.
  const [saveError, setSaveError] = useState<string | null>(null);
  const [flagged, setFlagged] = useState<{ n: number; claim: string }[]>([]);
  const [comment, setComment] = useState("");
  // Unsaved narration lines: Approve waits, so the old lines aren't voiced by mistake.
  const [narrationDirty, setNarrationDirty] = useState(false);

  const rows = draft ?? toRows(project.slides);
  const dirty = draft !== null;
  useEffect(() => props.onDirty(dirty), [dirty]);
  useEffect(() => () => props.onDirty(false), []);

  const previews = useMemo(() => new Map(project.outputs.filter((o) => o.kind === "preview" && o.slideN != null).map((o) => [o.slideN!, o])), [project.outputs]);
  const saved = useMemo(() => new Map(project.slides.map((s) => [s.n, s])), [project.slides]);
  const flaggedCount = project.slides.reduce((k, s) => k + s.claims.filter((c) => c.status === "flagged").length, 0);
  const previewFailed = project.progress?.startsWith("Previews failed") ? project.progress : null;

  const edit = (fn: (rows: Row[]) => Row[]) => setDraft(fn(rows));
  const act = async (kind: Busy, fn: () => Promise<void>) => {
    setError(null);
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      if (kind === "save") return setSaveError((e as Error).message);
      if (e instanceof ApiError && Array.isArray(e.body?.savedRules)) props.onSavedRules(e.body.savedRules);
      if (e instanceof ApiError && Array.isArray(e.body?.flagged)) setFlagged(e.body.flagged);
      else setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const gaps = rows.flatMap((r, i) => {
      const m = missingSlots(r.slide.layout, r.slide.slots);
      return [...(m.length ? [`slide ${i + 1} needs ${m.join(", ")}`] : []), ...(r.slide.layout === "figure" && r.slide.figureImageId == null ? [`slide ${i + 1} needs a figure`] : [])];
    });
    setSaveError(null);
    if (gaps.length) return setSaveError(`Before saving: ${gaps.join("; ")}.`);
    return act("save", async () => {
      const since = Date.now();
      const r = await api.put<{ slides: Slide[] }>(`/api/studio/projects/${project.id}/slides`, { slides: rows.map(editOf) });
      setDraft(null);
      setFlagged([]);
      props.onSlides(r.slides, true, since);
    });
  };
  const keep = (n: number, claim: number) =>
    act("keep", async () => {
      const r = await api.post<{ slides: Slide[] }>(`/api/studio/projects/${project.id}/slides/${n}/keep`, { claim });
      setFlagged((f) => f.filter((x) => !(x.n === n && x.claim === project.slides.find((s) => s.n === n)?.claims[claim]?.text)));
      props.onSlides(r.slides, false, Date.now());
    });
  const sendComment = () =>
    act("comment", async () => {
      const since = Date.now();
      const before = project.slides.map(contentOf).join("|");
      const r = await api.post<{ slides: Slide[]; savedRules: Rule[] }>(`/api/studio/projects/${project.id}/comment`, { comment: comment.trim() });
      setComment("");
      props.onSavedRules(r.savedRules);
      props.onSlides(r.slides, r.slides.map(contentOf).join("|") !== before, since);
    });
  const approve = () =>
    act("approve", async () => {
      setFlagged([]);
      await api.post(`/api/studio/projects/${project.id}/approve`);
      props.onApproved();
    });

  const locked = busy !== null;
  return (
    <section className="panel stack" aria-labelledby="checkin-2">
      <div className="row">
        <div className="grow">
          <h2 id="checkin-2">Check-in 2 · Script</h2>
          <p className="muted">Edit any line, reorder, cut or add slides, or comment in words. Expand a claim to see where it comes from.</p>
        </div>
        <button type="button" className="primary" disabled={locked || dirty || narrationDirty} onClick={() => void approve()} title={dirty || narrationDirty ? "Save or discard your edits first" : undefined}>
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
      </div>
      {project.chosenAngle && (
        <p className="faint">
          Angle: <strong>{project.chosenAngle.hook}</strong> · for {project.chosenAngle.audience}
        </p>
      )}
      {flaggedCount > 0 && !flagged.length && <div className="notice warn">{flaggedCount} claim{flaggedCount === 1 ? "" : "s"} still flagged. Fix the slide, or press “Keep anyway” on each, before approving.</div>}
      {flagged.length > 0 && (
        <div className="notice fail" role="alert">
          <p>Approval needs every flagged claim fixed or kept:</p>
          <ul>{flagged.map((f, i) => <li key={i}>Slide {f.n}: {f.claim}</li>)}</ul>
        </div>
      )}
      {previewFailed && <div className="notice warn">{previewFailed}</div>}
      <ErrorNote error={error} />

      <ol className="script">
        {rows.map((r, i) => {
          const was = r.from != null ? saved.get(r.from) : undefined;
          const changed = !was || contentOf(was) !== contentOf(r.slide) || r.from !== i + 1;
          const p = r.from != null ? previews.get(r.from) : undefined;
          return (
            <SlideRow
              key={r.key}
              slide={r.slide}
              index={i}
              count={rows.length}
              images={images}
              preview={p ? `/api/studio/projects/${project.id}/previews/${r.from}?v=${p.createdAt}` : null}
              previewNote={!was ? "New slide: previewed after you save" : changed && dirty ? "Shows the saved version" : null}
              disabled={locked}
              onChange={(slide) => edit((rs) => rs.map((x) => (x.key === r.key ? { ...x, slide } : x)))}
              onMove={(d) => edit((rs) => {
                const next = [...rs];
                [next[i], next[i + d]] = [next[i + d], next[i]];
                return next;
              })}
              onCut={() => edit((rs) => rs.filter((x) => x.key !== r.key))}
              onAddAfter={() => edit((rs) => {
                const fresh: Row = { key: `new${nextKey++}`, from: null, slide: { n: 0, layout: "point", slots: slotsFor("point"), figureImageId: null, take: null, claims: [], issues: [], changedInReview: false } };
                return [...rs.slice(0, i + 1), fresh, ...rs.slice(i + 1)];
              })}
              load={props.load}
              onKeep={!dirty && r.from != null ? (c) => void keep(r.from!, c) : undefined}
              keepDisabled={locked}
            />
          );
        })}
      </ol>

      <div className={`edit-bar stack${dirty ? " dirty" : ""}`}>
        <ErrorNote error={saveError} />
        <div className="row">
        <span className="grow faint">{dirty ? "You have unsaved edits. Claims are checked again when you save." : "No unsaved edits."}</span>
        {dirty && <button type="button" className="quiet" disabled={locked} onClick={() => { setDraft(null); setSaveError(null); }}>Discard edits</button>}
        <button type="button" className="primary" disabled={locked || !dirty} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save edits"}</button>
        </div>
      </div>

      <div className="stack comment-box">
        <label className="field">
          Comment on the script
          <textarea rows={2} value={comment} disabled={locked || dirty} onChange={(e) => setComment(e.target.value)} placeholder="e.g. cut slide 4 and make the hook punchier. Say “always …” to save it to your style guide." />
        </label>
        <div className="row">
          <button type="button" disabled={locked || dirty || !comment.trim()} onClick={() => void sendComment()}>{busy === "comment" ? "Revising…" : "Send comment"}</button>
          {busy === "comment" && <span className="faint" role="status">The model is revising the script. This can take a minute.</span>}
          {dirty && <span className="faint">Save or discard your edits before commenting.</span>}
        </div>
      </div>
      <NarrationReview project={project} disabled={busy !== null} onChanged={props.onApproved} onDirty={setNarrationDirty} />
    </section>
  );
}
