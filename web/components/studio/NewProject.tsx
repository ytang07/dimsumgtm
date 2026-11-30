import { useEffect, useState } from "react";
import { api, FORMAT_LABELS, FORMATS, PRESET_FORMATS, PRESET_IDS, PRESET_LABELS, unservedFormat, type Format, type Model, type PresetId, type Project, type Source, type StyleSnapshot } from "../../api";
import { go, useApi } from "../../hooks";
import { ErrorNote, ModelSelect } from "../common";

const KIND: Record<Source["kind"], string> = { blog: "Blog", arxiv: "arXiv", file: "File" };

export function PresetPicks({ value, onChange, disabled }: { value: PresetId[]; onChange: (v: PresetId[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="presets" disabled={disabled}>
      <legend>Sizes</legend>
      {PRESET_IDS.map((p) => (
        <label key={p} className="check">
          <input type="checkbox" checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
          {PRESET_LABELS[p]}
          <span className="faint"> · {PRESET_FORMATS[p].length === 3 ? "all three" : PRESET_FORMATS[p].map((f) => FORMAT_LABELS[f].toLowerCase()).join(", ")}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function NewProject({ onCancel }: { onCancel: () => void }) {
  const sources = useApi<Source[]>("/api/studio/sources");
  const models = useApi<Model[]>("/api/models");
  const style = useApi<StyleSnapshot>("/api/studio/style");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [title, setTitle] = useState("");
  const [modelId, setModelId] = useState<number | null>(null);
  const [presets, setPresets] = useState<PresetId[] | null>(null);
  const [formats, setFormats] = useState<Record<Format, boolean>>({ carousel: true, infographic: true, diagram: true });
  const [pause, setPause] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (presets == null && style.data) setPresets(style.data.settings.defaultPresets);
  }, [style.data]);

  const unserved = unservedFormat(formats, presets ?? []);
  const ready = (sources.data ?? []).filter((s) => s.status === "ready");
  const needle = q.trim().toLowerCase();
  const shown = needle ? ready.filter((s) => `${s.title} ${s.origin} ${s.authors.join(" ")}`.toLowerCase().includes(needle)) : ready;
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const create = async () => {
    setError(null);
    setBusy(true);
    try {
      const p = await api.post<Project>("/api/studio/projects", { sourceIds: picked, modelId, presets: presets ?? undefined, formats, pauseAfterCarousel: pause && formats.carousel, ...(title.trim() && { title: title.trim() }) });
      go(`studio/${p.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="panel stack" aria-label="New project">
      <h2>New project</h2>
      <ErrorNote error={error ?? sources.error ?? models.error} />
      {sources.data && ready.length === 0 ? (
        <p className="empty">
          No ready sources yet. Add a post or paper in the <a href="#/library">Library</a> first.
        </p>
      ) : (
        <div className="stack">
          <label className="field">
            Sources
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library" />
          </label>
          <ul className="source-picks">
            {shown.map((s) => (
              <li key={s.id}>
                <label className="check">
                  <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
                  <span className="grow">
                    <span className="source-title">{s.title || s.origin}</span>
                    <span className="faint">
                      {" "}
                      {KIND[s.kind]}
                      {s.mine ? " · mine" : s.authors.length ? ` · ${s.authors.slice(0, 2).join(", ")}${s.authors.length > 2 ? " et al." : ""}` : ""}
                    </span>
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="faint">Nothing matches “{q}”.</li>}
          </ul>
          <p className="faint">{picked.length ? `${picked.length} picked` : "Pick one or more sources."}</p>
        </div>
      )}
      <div className="row">
        <label className="field grow">
          Title (optional)
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the first source's title" />
        </label>
        {models.data && models.data.length > 0 ? (
          <ModelSelect models={models.data} value={modelId} onChange={setModelId} />
        ) : (
          models.data && <p className="muted">Add a model in <a href="#/models">Models</a> first.</p>
        )}
      </div>
      {models.data?.find((m) => m.id === modelId)?.caps.vision === false && <p className="faint">This model can't check slides visually; only text fit is checked.</p>}
      <fieldset className="presets">
        <legend>Make</legend>
        {FORMATS.map((f) => (
          <label key={f} className="check">
            <input type="checkbox" checked={formats[f]} onChange={(e) => setFormats((x) => ({ ...x, [f]: e.target.checked }))} />
            {FORMAT_LABELS[f]}
          </label>
        ))}
      </fieldset>
      <PresetPicks value={presets ?? []} onChange={setPresets} />
      {formats.carousel && (formats.infographic || formats.diagram) && (
        <label className="check">
          <input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} />
          Check in after the carousel, before the infographic and diagram are made
        </label>
      )}
      {unserved && <p className="problem">{FORMAT_LABELS[unserved]} needs a size that serves it.</p>}
      <div className="row">
        <button type="button" className="primary" disabled={busy || !picked.length || modelId == null || !presets?.length || !FORMATS.some((f) => formats[f]) || !!unserved} onClick={() => void create()}>
          {busy ? "Creating…" : "Create"}
        </button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
