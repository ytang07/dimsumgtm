import { useState } from "react";
import { api, type Project, type Rule } from "../../api";
import { ErrorNote } from "../common";

// Check-in 1: three angles to pick from, or words to get different ones.
export function Angles({ project, onDone }: { project: Project; onDone: (savedRules: Rule[]) => void }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (label: string, body: { pick?: number; comment?: string; more?: boolean }) => {
    setError(null);
    setBusy(label);
    try {
      const r = await api.post<{ project: Project; savedRules: Rule[] }>(`/api/studio/projects/${project.id}/angles`, body);
      setComment("");
      onDone(r.savedRules);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const note = comment.trim();

  return (
    <section className="panel stack" aria-labelledby="checkin-1">
      <div>
        <h2 id="checkin-1">Check-in 1 · Angles</h2>
        <p className="muted">Pick the angle to write up, or say what you'd rather see.</p>
      </div>
      {project.contextNote && <div className="notice warn">{project.contextNote}</div>}
      <ErrorNote error={error} />
      <ol className="angles">
        {project.angles.map((a, i) => (
          <li key={i} className="angle">
            <span className="faint">#{i + 1}</span>
            <h3>{a.hook}</h3>
            <p className="faint">For {a.audience}</p>
            <p>{a.argument}</p>
            <div className="row angle-foot">
              <span className="faint">About {a.slideCount} slides</span>
              <button type="button" className="primary" disabled={!!busy} onClick={() => void send(`pick${i}`, { pick: i, ...(note && { comment: note }) })}>
                {busy === `pick${i}` ? "Starting…" : note ? "Pick, with comment" : "Pick"}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <label className="field">
        Comment
        <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. like #2 but for engineers. Say “always …” to save it to your style guide." />
      </label>
      <div className="row">
        <button type="button" disabled={!!busy || !note} onClick={() => void send("comment", { comment: note })}>{busy === "comment" ? "Sending…" : "New angles from comment"}</button>
        <button type="button" className="quiet" disabled={!!busy} onClick={() => void send("more", { more: true })}>{busy === "more" ? "Asking…" : "More angles"}</button>
        {note && <span className="faint">Picking an angle sends this comment with it.</span>}
      </div>
    </section>
  );
}
