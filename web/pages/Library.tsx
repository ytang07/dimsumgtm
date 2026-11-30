import { useEffect, useState } from "react";
import { api, ApiError, uploadFile, when, type Model, type Source, type SourceDetail as Detail, type SourceKind } from "../api";
import { ErrorNote, ModelSelect, PageHead, Status, useFlash } from "../components/common";
import { SourceDetail } from "../components/studio/SourceDetail";
import { useApi } from "../hooks";

const KIND_NAMES: Record<SourceKind, string> = { blog: "Blog", arxiv: "arXiv", file: "File" };
const ACCEPT = "application/pdf,text/markdown,text/plain,image/png,image/jpeg,image/webp,.md,.markdown,.txt";

export function Library() {
  const sources = useApi<Source[]>("/api/studio/sources");
  const models = useApi<Model[]>("/api/models");
  const [modelId, setModelId] = useState<number | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const flash = useFlash();

  const list = sources.data ?? [];
  const reading = list.some((s) => s.status === "reading");
  const statusKey = list.map((s) => `${s.id}:${s.status}`).join(",");
  const detail = useApi<Detail>(selected ? `/api/studio/sources/${selected}` : null, [selected, statusKey]);

  // Poll every 2 s until nothing is still being read; each poll schedules the next, so a failed reload doesn't stop it.
  useEffect(() => {
    if (!reading) return;
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await sources.reload();
      if (alive) t = setTimeout(tick, 2000);
    };
    t = setTimeout(tick, 2000);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [reading, sources.reload]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setError(null);
    flash.clear();
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 && e.body?.projects?.length ? `Used by: ${e.body.projects.join(", ")}. ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const added = async (r: { source: Source; existed: boolean }) => {
    if (r.existed) flash.ok(`"${r.source.title}" is already in your library.`);
    setSelected(r.source.id);
    await sources.reload();
  };

  const addUrl = () =>
    run("Adding…", async () => {
      await added(await api.post("/api/studio/sources", { url, ...(modelId != null && { modelId }) }));
      setUrl("");
    });
  const addFiles = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      await run(`Uploading ${f.name}…`, async () => added(await uploadFile(`/api/studio/sources/upload${modelId != null ? `?modelId=${modelId}` : ""}`, f)));
    }
  };
  const setMine = (s: Source, mine: boolean) => run("Saving…", async () => {
      await api.patch(`/api/studio/sources/${s.id}`, { mine });
      await sources.reload();
    });
  const refresh = (s: Source) => run("Refreshing…", async () => {
      await api.post(`/api/studio/sources/${s.id}/refresh`, modelId != null ? { modelId } : {});
      await sources.reload();
    });
  const remove = (s: Source) => {
    if (!confirm(`Delete "${s.title}" from the library?`)) return;
    void run("Deleting…", async () => {
      await api.del(`/api/studio/sources/${s.id}`);
      if (selected === s.id) setSelected(null);
      await sources.reload();
    });
  };

  return (
    <>
      <PageHead title="Library">Articles, papers and files to draw on. Each is read once, split into passages you can cite, and kept here.</PageHead>
      <ErrorNote error={error ?? sources.error} />
      {flash.node}

      <section className="panel stack">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void addUrl();
          }}
        >
          <label className="field grow">
            Link to a blog post or arXiv paper
            <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </label>
          <button type="submit" className="primary" disabled={!!busy || !url.trim()}>Add</button>
          {models.data && models.data.length > 0 && (
            <div title="Used to describe images found in a source. Without a model, images are kept undescribed.">
              <ModelSelect models={models.data} value={modelId} onChange={setModelId} />
            </div>
          )}
        </form>
        <label
          className="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void addFiles(e.dataTransfer.files);
          }}
        >
          <input type="file" multiple accept={ACCEPT} onChange={(e) => e.target.files && void addFiles(e.target.files)} />
          <span>Drop files here, or choose them. PDF, Markdown, text, PNG, JPEG or WebP.</span>
        </label>
        <p className="faint">{busy ?? "Images are described only when a model is picked."}</p>
      </section>

      <section className="section">
        <h2>Sources</h2>
        {sources.loading && !sources.data ? null : list.length === 0 ? (
          <p className="empty">Nothing here yet. Paste a link or drop a file above.</p>
        ) : (
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Kind</th>
                  <th>Status</th>
                  <th>Added</th>
                  <th>Mine</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} aria-selected={selected === s.id}>
                    <td>
                      <button type="button" className="quiet lib-title" aria-pressed={selected === s.id} onClick={() => setSelected(selected === s.id ? null : s.id)}>
                        {s.title || s.origin}
                      </button>
                      {s.status === "failed" && s.error && <p className="problem">{s.error}</p>}
                    </td>
                    <td>{KIND_NAMES[s.kind]}</td>
                    <td><Status value={s.status} /></td>
                    <td>{when(s.addedAt)}</td>
                    <td>
                      <label className="check">
                        <input type="checkbox" checked={s.mine} disabled={!!busy} onChange={(e) => void setMine(s, e.target.checked)} />
                        <span className="visually-hidden">Mine: {s.title}</span>
                      </label>
                    </td>
                    <td>
                      <div className="row">
                        {s.status === "failed" && s.kind !== "file" && <button type="button" disabled={!!busy} onClick={() => void refresh(s)}>Refresh</button>}
                        <button type="button" className="quiet danger" disabled={!!busy} onClick={() => remove(s)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && detail.data && detail.data.id === selected && (
        <div className="section">
          <SourceDetail source={detail.data} />
        </div>
      )}
      {selected && detail.error && <ErrorNote error={detail.error} />}
    </>
  );
}
