import { useState } from "react";
import { when, type Project, type ProjectState } from "../api";
import { ErrorNote, PageHead, Status } from "../components/common";
import { NewProject } from "../components/studio/NewProject";
import { go, useApi } from "../hooks";

export const STATE_LABELS: Record<ProjectState, string> = {
  reading: "Reading sources",
  angles: "Check-in 1 · pick an angle",
  scripting: "Writing the script",
  script: "Check-in 2 · review the script",
  rendering: "Rendering",
  review: "Check-in 3 · review the slides",
  done: "Done",
  failed: "Failed",
};
const DOT: Record<ProjectState, string> = { reading: "running", scripting: "running", rendering: "running", angles: "signed_out", script: "signed_out", review: "signed_out", done: "done", failed: "failed" };

export function Studio() {
  const projects = useApi<Project[]>("/api/studio/projects");
  const [creating, setCreating] = useState(false);
  const list = projects.data ?? [];
  return (
    <>
      <PageHead
        title="Studio"
        actions={!creating && <button type="button" className="primary" onClick={() => setCreating(true)}>New project</button>}
      >
        Turn sources from your library into a carousel. You check in three times: the angle, the script, and the finished slides.
      </PageHead>
      <ErrorNote error={projects.error} />
      {creating && <NewProject onCancel={() => setCreating(false)} />}
      <section className="section">
        <h2>Projects</h2>
        {projects.loading && !projects.data ? null : list.length === 0 ? (
          <p className="empty">No projects yet. Start one with New project.</p>
        ) : (
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Where it is</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => go(`studio/${p.id}`)}>
                    <td>
                      <a href={`#/studio/${p.id}`} className="lib-title" onClick={(e) => e.stopPropagation()}>{p.title}</a>
                    </td>
                    <td><Status value={DOT[p.state]} label={STATE_LABELS[p.state]} /></td>
                    <td>{when(p.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
