import { useState } from "react";
import { api, ApiError, PRESET_LABELS, type ProjectDetail, type Rule } from "../../api";
import { ErrorNote } from "../common";
import { CarouselStrip } from "./ReviewCheckin";

// The optional check-in after the carousel: look it over, then go on to the infographic and diagram, with a comment to steer them.
export function CarouselCheckin({ project, onSavedRules, onContinued }: { project: ProjectDetail; onSavedRules: (rules: Rule[]) => void; onContinued: () => void }) {
  const [comment, setComment] = useState(project.diagramNote ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = (id: number, v: number) => `/api/studio/projects/${project.id}/outputs/${id}?v=${v}`;
  const go = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api.post<{ savedRules: Rule[] }>(`/api/studio/projects/${project.id}/continue`, comment.trim() ? { comment: comment.trim() } : {});
      onSavedRules(r.savedRules ?? []);
      onContinued();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && Array.isArray(e.body?.savedRules)) onSavedRules(e.body.savedRules);
      setBusy(false);
    }
  };
  const presets = [...new Set(project.outputs.filter((o) => o.kind === "png").map((o) => o.preset))];
  return (
    <section className="panel stack" aria-labelledby="checkin-carousel">
      <h2 id="checkin-carousel">Check-in · the finished carousel</h2>
      <p className="muted">Look over the carousel. The infographic and diagram are made from it next. You can redo slides once everything is ready.</p>
      <ErrorNote error={error} />
      <div className="row">
        {project.outputs.filter((o) => o.kind === "pdf" && o.format === "carousel").map((o) => <a key={o.id} className="button" href={file(o.id, o.createdAt)} target="_blank" rel="noreferrer">PDF · {PRESET_LABELS[o.preset]}</a>)}
      </div>
      {presets.map((preset) => <CarouselStrip key={preset} project={project} preset={preset} file={(o) => file(o.id, o.createdAt)} />)}
      <label className="field">
        Anything for the infographic and diagram? (optional)
        <textarea rows={3} value={comment} disabled={busy} placeholder="For example: focus the diagram on the loop" onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void go()}>{busy ? "Starting…" : "Continue"}</button>
      </div>
    </section>
  );
}
