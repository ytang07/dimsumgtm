import { useEffect, useRef, useState } from "react";
import { api, type Diagram, type ProjectDetail } from "../../api";
import { ErrorNote } from "../common";

// One diagram's narration at check-in 2: each line Yujian will speak, editable, with StoryScope's notes. Nothing is voiced until Approve.
function DiagramNarration({ project, d, disabled, onSaved, onDirty }: { project: ProjectDetail; d: Diagram; disabled: boolean; onSaved: () => void; onDirty: (n: number, dirty: boolean) => void }) {
  const n = d.narration;
  const [lines, setLines] = useState<string[]>([n.intro, ...n.steps, n.outro]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const original = [n.intro, ...n.steps, n.outro];
  const changed = lines.some((l, i) => l !== original[i]);
  // Unsaved lines hold back Approve, so nothing is voiced from the old text.
  useEffect(() => onDirty(d.n, changed), [changed]);
  useEffect(() => () => onDirty(d.n, false), []);
  const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  const limit = (i: number) => (i === 0 || i === lines.length - 1 ? 35 : 40);
  const label = (i: number) => (i === 0 ? "Intro, over the title card" : i === lines.length - 1 ? "Outro, over the finished diagram" : `Step ${i}: ${d.steps[i - 1]?.caption ?? ""}`);
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.put(`/api/studio/projects/${project.id}/diagrams/${d.n}/narration`, { intro: lines[0], steps: lines.slice(1, -1), outro: lines.at(-1) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="stack panel">
      <h4>Diagram {d.n}: {d.title}</h4>
      <p className="muted">{d.hook}</p>
      {lines.map((t, i) => (
        <label key={i} className="field">
          <span>
            {label(i)}
            {n.edited[i] && <span className="tag user">Yours</span>}
            <span className={words(t) > limit(i) ? "problem" : "faint"}> · {words(t)}/{limit(i)} words</span>
          </span>
          <textarea rows={2} value={t} disabled={disabled || busy} onChange={(e) => setLines(lines.map((x, j) => (j === i ? e.target.value : x)))} />
        </label>
      ))}
      {n.notes.length > 0 && (
        <div className="stack">
          <span className="faint">StoryScope notes</span>
          <ul>{n.notes.map((x, i) => <li key={i} className="faint">{x}</li>)}</ul>
        </div>
      )}
      <ErrorNote error={error} />
      {changed && (
        <div className="row">
          <button type="button" className="primary" disabled={disabled || busy || lines.some((l) => !l.trim())} onClick={() => void save()}>{busy ? "Saving…" : "Save narration"}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => setLines(original)}>Undo changes</button>
        </div>
      )}
    </li>
  );
}

/** Check-in 2's narration panel: what Yujian will say over each diagram video, reviewed before anything is voiced. */
export function NarrationReview({ project, disabled, onChanged, onDirty }: { project: ProjectDetail; disabled: boolean; onChanged: () => void; onDirty: (dirty: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const dirtyDiagrams = useRef(new Set<number>());
  const markDirty = (n: number, dirty: boolean) => {
    if (dirty) dirtyDiagrams.current.add(n);
    else dirtyDiagrams.current.delete(n);
    onDirty(dirtyDiagrams.current.size > 0);
  };
  const planFailed = !project.busy && project.progress?.startsWith("Planning the diagrams failed") ? project.progress : null;
  const replan = async () => {
    const mine = project.diagrams.some((d) => d.narration.edited.some(Boolean));
    if (mine && !confirm("Planning again replaces the diagrams and every narration line, including the ones you wrote. Plan again?")) return;
    setError(null);
    try {
      await api.post(`/api/studio/projects/${project.id}/diagrams/plan`);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!project.formats.diagram) return null;
  const planning = project.busy && !!project.progress?.startsWith("Planning the diagrams");
  return (
    <section className="stack" aria-labelledby="narration">
      <h3 id="narration">Diagrams and narration</h3>
      <p className="muted">What you'll say over each diagram video, in your cloned voice. Edit any line; nothing is voiced until you approve.</p>
      <ErrorNote error={error ?? planFailed} />
      {project.derivedStale && (
        <div className="notice warn row">
          <span className="grow">The script changed since these diagrams and their narration were planned.</span>
          <button type="button" disabled={disabled || project.busy} onClick={() => void replan()}>Re-plan diagrams and narration</button>
        </div>
      )}
      {planning ? (
        <p className="faint" role="status">{project.progress}…</p>
      ) : project.diagrams.length === 0 ? (
        <div className="row">
          <span className="grow faint">No diagrams planned yet.</span>
          <button type="button" disabled={disabled || project.busy} onClick={() => void replan()}>Plan diagrams and narration</button>
        </div>
      ) : (
        <ol className="stack">
          {project.diagrams.map((d) => <DiagramNarration key={`${d.n}:${d.narration.intro}:${d.narration.steps.join("|")}:${d.narration.outro}`} project={project} d={d} disabled={disabled || project.busy} onSaved={onChanged} onDirty={markDirty} />)}
        </ol>
      )}
    </section>
  );
}
