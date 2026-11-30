import { useState } from "react";
import { api, ApiError, PRESET_LABELS, type Output, type PresetId, type Project, type ProjectDetail, type Rule, type Slide } from "../../api";
import { ErrorNote } from "../common";
import { PresetPicks } from "./NewProject";

type Busy = { kind: "redo"; n: number } | { kind: "rerender" | "branch" | "finish" | "animate" } | null;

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
      const r = await api.post<{ slides: Slide[]; outputs: Output[]; savedRules: Rule[]; animating: boolean }>(`/api/studio/projects/${project.id}/slides/${n}/redo`, { comment });
      setRedo(null);
      props.onSavedRules(r.savedRules);
      props.onRedone(r.slides, r.outputs);
      if (r.animating) props.onChanged(); // follow the animation's progress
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
  const animate = () =>
    act({ kind: "animate" }, async () => {
      await api.post(`/api/studio/projects/${project.id}/animate`);
      props.onChanged();
    });
  const finish = () =>
    act({ kind: "finish" }, async () => {
      await api.post(`/api/studio/projects/${project.id}/finish`);
      props.onChanged();
    });

  // The project itself is busy while it animates in the background.
  const locked = busy !== null || project.busy;
  const mp4 = project.outputs.find((o) => o.kind === "mp4");
  const gif = project.outputs.find((o) => o.kind === "gif");
  const animating = project.busy && !!project.progress?.startsWith("Animating");
  const animationFailed = !project.busy && project.progress?.startsWith("Animation failed") ? project.progress : null;
  const pdfs = project.outputs.filter((o) => o.kind === "pdf");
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

      {project.presets.map((preset) => {
        const pngs = project.outputs.filter((o) => o.kind === "png" && o.preset === preset).sort((a, b) => (a.slideN ?? 0) - (b.slideN ?? 0));
        return (
          <div key={preset} className="stack">
            <h3>{PRESET_LABELS[preset]}</h3>
            {pngs.length === 0 ? (
              <p className="faint">Nothing rendered at this size yet. Re-render to make it.</p>
            ) : (
              <ol className={`slide-strip ${preset}`}>
                {pngs.map((o) => {
                  const s = project.slides.find((x) => x.n === o.slideN);
                  const n = o.slideN!;
                  return (
                    <li key={o.id} className={s?.issues.length ? "has-issues" : undefined}>
                      <a href={file(o)} target="_blank" rel="noreferrer"><img src={file(o)} alt={`Slide ${n}`} loading="lazy" /></a>
                      <div className="row">
                        <strong>{n}</strong>
                        {s?.changedInReview && <span className="tag user">Changed in review</span>}
                      </div>
                      {s?.issues.map((t, i) => <p key={i} className="problem">{t}</p>)}
                      {atReview && preset === project.presets[0] && (redo?.n === n ? (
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
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        );
      })}
      <div className="stack" aria-labelledby="animation">
        <h3 id="animation">Animation{mp4 ? ` · ${PRESET_LABELS[mp4.preset]}` : ""}</h3>
        {animating ? (
          <p className="faint" role="status">{project.progress}. Making the MP4, then the GIF.</p>
        ) : mp4 && gif ? (
          <div className="animation-row">
            <figure>
              <video src={file(mp4)} controls loop muted playsInline preload="metadata" aria-label="Animation, MP4" />
              <figcaption className="row"><strong>MP4</strong><a href={file(mp4)} download>Download</a></figcaption>
            </figure>
            <figure>
              <img src={file(gif)} alt="Animation, GIF" loading="lazy" />
              <figcaption className="row"><strong>GIF</strong><a href={file(gif)} download>Download</a></figcaption>
              {gif.note && <p className="problem">{gif.note}</p>}
            </figure>
          </div>
        ) : (
          <p className="faint">{project.animate ? "No animation yet." : "This project doesn't make an animation."}</p>
        )}
        {animationFailed && <div className="notice warn">{animationFailed}</div>}
        {!animating && (
          <div className="row">
            <button type="button" disabled={locked} onClick={() => void animate()}>{busy?.kind === "animate" ? "Starting…" : mp4 ? "Re-make animation" : "Make animation"}</button>
            {mp4 && <span className="faint">Re-make it after changing the animation settings in the style guide.</span>}
          </div>
        )}
      </div>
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
