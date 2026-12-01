import { useState, type ReactNode } from "react";
import { useCarousel } from "./useCarousel";
import { api, ApiError, PRESET_FORMATS, PRESET_LABELS, type Output, type PresetId, type Project, type ProjectDetail, type Rule, type Slide } from "../../api";
import { ErrorNote } from "../common";
import { PresetPicks } from "./NewProject";
import { PublishButton } from "./PublishButton";

type Busy = { kind: "redo"; n: number } | { kind: "rerender" | "branch" | "finish" } | null;

// One size of the main carousel, in posting order. Script slides get `slideFooter`; the build-up's slides are marked with their diagram.
export function CarouselStrip({ project, preset, file, children, publish }: { project: ProjectDetail; preset: PresetId; file: (o: Output) => string; children?: (n: number) => ReactNode; publish?: boolean }) {
  const entries = useCarousel(project, preset);
  const byId = new Map(project.outputs.map((o) => [o.id, o]));
  if (entries === null) return null;
  return (
    <div className="stack">
      <div className="row">
        <h3 className="grow">{PRESET_LABELS[preset]}</h3>
        {publish && entries.length > 0 && <PublishButton projectId={project.id} outputIds={entries.map((e) => e.outputId)} label="Publish carousel…" disabled={project.busy} />}
      </div>
      {entries.length === 0 ? (
        <p className="faint">Nothing rendered at this size yet. Re-render to make it.</p>
      ) : (
        <ol className={`slide-strip ${preset}`}>
          {entries.map((e) => {
            const o = byId.get(e.outputId);
            if (!o) return null;
            const s = e.kind === "slide" ? project.slides.find((x) => x.n === e.n) : undefined;
            return (
              <li key={e.outputId} className={[s?.issues.length ? "has-issues" : "", e.kind === "diagram" ? "diagram-slide" : ""].join(" ").trim() || undefined}>
                <a href={file(o)} target="_blank" rel="noreferrer"><img src={file(o)} alt={e.kind === "slide" ? `Slide ${e.n}` : `Diagram ${e.diagram}, step ${e.step}`} loading="lazy" /></a>
                {e.kind === "slide" ? children?.(e.n) : <span className="tag">Diagram {e.diagram} · step {e.step}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// Check-in 3 (and a finished project): the rendered slides, files, and what to do next.
export function ReviewCheckin(props: {
  project: ProjectDetail;
  onRedone: (slides: Slide[], outputs: Output[]) => void;
  onSavedRules: (rules: Rule[]) => void;
  onChanged: () => void;
  onBranched: (id: number) => void;
}) {
  const { project } = props;
  const atReview = project.state === "review";
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [redo, setRedo] = useState<{ n: number; text: string } | null>(null);
  const [presets, setPresets] = useState<PresetId[]>(project.presets);

  const act = async (b: Busy, fn: () => Promise<void>) => {
    setError(null);
    setBusy(b);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && Array.isArray(e.body?.savedRules)) props.onSavedRules(e.body.savedRules);
    } finally {
      setBusy(null);
    }
  };
  const sendRedo = (n: number, comment: string) =>
    act({ kind: "redo", n }, async () => {
      const r = await api.post<{ slides: Slide[]; outputs: Output[]; savedRules: Rule[]; derivedStale: boolean }>(`/api/studio/projects/${project.id}/slides/${n}/redo`, { comment });
      setRedo(null);
      props.onSavedRules(r.savedRules);
      props.onRedone(r.slides, r.outputs);
      if (r.derivedStale) props.onChanged(); // shows that the infographic and diagrams are now out of date
    });
  const presetsChanged = presets.length !== project.presets.length || presets.some((p) => !project.presets.includes(p));
  const rerender = () =>
    act({ kind: "rerender" }, async () => {
      await api.post(`/api/studio/projects/${project.id}/rerender`, presetsChanged ? { presets } : {});
      props.onChanged();
    });
  const branch = () =>
    act({ kind: "branch" }, async () => {
      const b = await api.post<Project>(`/api/studio/projects/${project.id}/branch`);
      props.onBranched(b.id);
    });
  const finish = () =>
    act({ kind: "finish" }, async () => {
      await api.post(`/api/studio/projects/${project.id}/finish`);
      props.onChanged();
    });

  // The project itself is busy while it animates in the background.
  const locked = busy !== null || project.busy;
  const pdfs = project.outputs.filter((o) => o.kind === "pdf" && o.format === "carousel");
  const issues = project.slides.reduce((k, s) => k + s.issues.length, 0);
  const file = (o: Output) => `/api/studio/projects/${project.id}/outputs/${o.id}?v=${o.createdAt}`;

  return (
    <section className="panel stack" aria-labelledby="checkin-3">
      <div className="row">
        <div className="grow">
          <h2 id="checkin-3">{atReview ? "Check-in 3 · Review" : "Finished"}</h2>
          <p className="muted">
            {atReview ? "Look over the finished slides. Redo any slide with a comment, or finish when you're happy." : "These files are ready. You can still re-render or branch into a new angle."}
          </p>
        </div>
        {atReview && <button type="button" className="primary" disabled={locked} onClick={() => void finish()}>{busy?.kind === "finish" ? "Finishing…" : "Finish"}</button>}
      </div>
      {issues > 0 && <div className="notice warn">The self-review left {issues} issue{issues === 1 ? "" : "s"} it couldn't fix. They're marked on their slides.</div>}
      <ErrorNote error={error} />

      <div className="row">
        {pdfs.map((o) => <a key={o.id} className="button" href={file(o)} target="_blank" rel="noreferrer">PDF · {PRESET_LABELS[o.preset]}</a>)}
        <a className="button" href={`/api/studio/projects/${project.id}/download`} download>Download all</a>
      </div>

      {project.presets.filter((p) => PRESET_FORMATS[p].includes("carousel")).map((preset) => (
        <CarouselStrip key={preset} project={project} preset={preset} file={file} publish>
          {(n) => {
            const s = project.slides.find((x) => x.n === n);
            return (
              <>
                <div className="row">
                  <strong>{n}</strong>
                  {s?.changedInReview && <span className="tag user">Changed in review</span>}
                </div>
                {s?.issues.map((t, i) => <p key={i} className="problem">{t}</p>)}
                {atReview && preset === project.presets.find((p) => PRESET_FORMATS[p].includes("carousel")) && (redo?.n === n ? (
                  <form
                    className="stack redo"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendRedo(n, redo.text.trim());
                    }}
                  >
                    <textarea rows={3} aria-label={`What to change on slide ${n}`} value={redo.text} disabled={locked} autoFocus onChange={(e) => setRedo({ n, text: e.target.value })} />
                    <div className="row">
                      <button type="submit" className="primary" disabled={locked || !redo.text.trim()}>{busy?.kind === "redo" ? "Redoing…" : "Redo slide"}</button>
                      <button type="button" className="quiet" disabled={locked} onClick={() => setRedo(null)}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <button type="button" className="quiet" disabled={locked} onClick={() => setRedo({ n, text: "" })}>Redo with a comment</button>
                ))}
              </>
            );
          }}
        </CarouselStrip>
      ))}
      {busy?.kind === "redo" && <p className="faint" role="status">Redoing slide {busy.n} and rendering it again. This can take a minute.</p>}

      <div className="stack next-steps">
        <PresetPicks value={presets} onChange={setPresets} disabled={locked} />
        <div className="row">
          <button type="button" disabled={locked || !presets.length} onClick={() => void rerender()}>{busy?.kind === "rerender" ? "Starting…" : presetsChanged ? "Re-render at these sizes" : "Re-render"}</button>
          <button type="button" disabled={locked} onClick={() => void branch()}>{busy?.kind === "branch" ? "Branching…" : "Branch into a new angle"}</button>
          <span className="faint">Re-rendering picks up any style guide changes. Branching starts a new project from the same sources.</span>
        </div>
      </div>
    </section>
  );
}
