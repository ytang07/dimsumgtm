import { useState } from "react";
import { appendHashtags, type HashtagSuggestions } from "../../server/publish/hashtags";
import { xLength } from "../../server/publish/limits";
import { api, type Draft } from "../api";
import { go, useApi } from "../hooks";
import { ErrorNote } from "./common";

interface Platform { name: string; inPublish: boolean }
interface Piece { key: string; kind: "carousel" | "infographic" | "video" | "gif" | "slides"; label: string; width: number; height: number; ratio: string; platforms: Platform[]; outputIds: number[]; suggested: { caption: string; xCaption: string } }
interface ProjectPieces { projectId: number; title: string; updatedAt: number; pieces: Piece[] }
interface Picked { projectId: number; piece: Piece; caption: string; xCaption: string; generating: boolean; suggesting: boolean; error: string | null }

const fileUrl = (projectId: number, outputId: number) => `/api/studio/projects/${projectId}/outputs/${outputId}`;

// Choose Studio pieces for New draft. Each picked piece becomes its own draft, with a caption you write or generate.
export function StudioPicker({ onCancel }: { onCancel: () => void }) {
  const list = useApi<ProjectPieces[]>("/api/studio/pieces");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPicked = (key: string) => picked.some((p) => p.piece.key === key);
  const toggle = (projectId: number, piece: Piece) =>
    setPicked((ps) => (isPicked(piece.key) ? ps.filter((p) => p.piece.key !== piece.key) : [...ps, { projectId, piece, caption: piece.suggested.caption, xCaption: piece.suggested.xCaption, generating: false, suggesting: false, error: null }]));
  const patch = (key: string, change: Partial<Picked>) => setPicked((ps) => ps.map((p) => (p.piece.key === key ? { ...p, ...change } : p)));

  const generate = async (p: Picked, tagsOnly = false) => {
    if (!tagsOnly && (p.caption !== p.piece.suggested.caption || p.xCaption !== p.piece.suggested.xCaption) && !confirm("Replace the caption and the X caption with a newly generated one?")) return;
    patch(p.piece.key, { generating: true, suggesting: tagsOnly, error: null });
    try {
      const url = `/api/studio/projects/${p.projectId}/caption`;
      if (tagsOnly) {
        const r = await api.post<HashtagSuggestions>(url, { key: p.piece.key, mode: "hashtags", caption: p.caption, xCaption: p.xCaption });
        setPicked((ps) => ps.map((current) => current.piece.key === p.piece.key ? { ...current, generating: false, caption: appendHashtags(current.caption, r.hashtags), xCaption: appendHashtags(current.xCaption, r.xHashtags, "x") } : current));
      } else {
        const r = await api.post<{ caption: string; xCaption: string }>(url, { key: p.piece.key });
        patch(p.piece.key, { generating: false, caption: r.caption, xCaption: r.xCaption });
      }
    } catch (e) {
      patch(p.piece.key, { generating: false, error: (e as Error).message });
    } finally {
      patch(p.piece.key, { suggesting: false });
    }
  };

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const drafts = await api.post<Draft[]>("/api/studio/drafts", {
        items: picked.map((p) => ({ projectId: p.projectId, outputIds: p.piece.outputIds, ...(p.caption.trim() && { caption: p.caption }), ...(p.xCaption.trim() && { xCaption: p.xCaption }) })),
      });
      go(drafts.length === 1 ? `publish/${drafts[0].id}` : "publish");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const projects = list.data ?? [];
  const generating = picked.some((p) => p.generating);
  return (
    <div className="editor">
      <section className="panel stack">
        <div className="row">
          <h2 className="grow">Choose from Studio</h2>
          <button type="button" className="quiet" onClick={onCancel}>Upload files instead</button>
        </div>
        <p className="faint">Each piece you tick becomes its own draft. Faded sites can't be posted to from here.</p>
        <ErrorNote error={list.error} />
        {list.data && !projects.length && (
          <p className="muted">
            No finished Studio pieces yet. <a href="#/studio">Make one in Studio</a>
          </p>
        )}
        {projects.map((proj) => (
          <div key={proj.projectId} className="stack">
            <h3>{proj.title}</h3>
            <ul className="piece-grid">
              {proj.pieces.map((piece) => {
                const p = picked.find((x) => x.piece.key === piece.key);
                const first = piece.outputIds[0];
                return (
                  <li key={piece.key} className={p ? "piece picked" : "piece"}>
                    <label className="piece-pick">
                      <input type="checkbox" checked={!!p} onChange={() => toggle(proj.projectId, piece)} aria-label={`${piece.label}, ${piece.ratio}`} />
                      {piece.kind === "video" ? (
                        <video src={fileUrl(proj.projectId, first)} muted preload="metadata" />
                      ) : (
                        <img src={fileUrl(proj.projectId, first)} alt="" loading="lazy" />
                      )}
                      <strong>{piece.label}</strong>
                    </label>
                    <div className="tags">
                      <span className="tag">{piece.width}×{piece.height} · {piece.ratio}</span>
                      {piece.outputIds.length > 1 && <span className="tag">{piece.outputIds.length} images</span>}
                      {piece.platforms.map((pl) => (
                        <span key={pl.name} className={pl.inPublish ? "tag site" : "tag site off"} title={pl.inPublish ? undefined : piece.kind === "gif" && pl.name === "Instagram" ? "Instagram doesn't take GIFs" : "Not in Publish"}>
                          {pl.name}
                        </span>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      {picked.length > 0 && (
        <section className="panel stack">
          <h2>Captions</h2>
          <p className="faint">Each caption starts from the piece's script. Edit it, or generate a fresh one with the project's model. Suggest hashtags to keep your wording. Tags appear at the end of each caption, where you can edit or remove them. X uses up to two; tags that won't fit are skipped.</p>
          {picked.map((p) => {
            const xLen = xLength(p.xCaption);
            return (
              <div key={p.piece.key} className="site-caption">
                <div className="row">
                  <strong className="grow">
                    {projects.find((x) => x.projectId === p.projectId)?.title} · {p.piece.label} · {p.piece.ratio}
                  </strong>
                  <button type="button" disabled={p.generating || busy} onClick={() => void generate(p, true)}>{p.suggesting ? "Suggesting…" : "Suggest hashtags"}</button>
                  <button type="button" disabled={p.generating || busy} onClick={() => void generate(p)}>
                    {p.generating && !p.suggesting ? "Generating…" : "Generate caption"}
                  </button>
                </div>
                {p.error && <p className="problem" role="alert">{p.error}</p>}
                <textarea disabled={p.generating || busy} value={p.caption} onChange={(e) => patch(p.piece.key, { caption: e.target.value })} rows={5} placeholder="Caption" aria-label={`Caption for ${p.piece.label}`} />
                <div className="row">
                  <span className="grow faint">X version (optional)</span>
                  <span className={xLen > 280 ? "over" : "faint"}>{xLen} / 280</span>
                </div>
                <textarea disabled={p.generating || busy} value={p.xCaption} onChange={(e) => patch(p.piece.key, { xCaption: e.target.value })} rows={2} placeholder="Shorter caption for X" aria-label={`X caption for ${p.piece.label}`} />
              </div>
            );
          })}
        </section>
      )}

      <ErrorNote error={error} />
      <div className="row editor-actions">
        <span className="faint grow">{picked.length ? "Next, pick accounts and times in each draft, then approve it." : "Tick the pieces you want to post."}</span>
        <button type="button" className="primary" disabled={!picked.length || busy || generating} onClick={() => void make()}>
          {busy ? "Making drafts…" : picked.length === 1 ? "Make draft" : `Make ${picked.length || ""} drafts`.replace("  ", " ")}
        </button>
      </div>
    </div>
  );
}
