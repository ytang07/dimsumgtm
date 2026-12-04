import { useEffect, useMemo, useState } from "react";
import { appendHashtags, type HashtagSuggestions } from "../../server/publish/hashtags";
import { checkTarget, xLength } from "../../server/publish/limits";
import { api, ApiError, POST_SITE_NAMES, uploadMedia, type ConnectorInfo, type Draft, type MediaItem, type PostSite } from "../api";
import { ErrorNote, PageHead } from "../components/common";
import { StudioPicker } from "../components/StudioPicker";
import { go, useApi } from "../hooks";
import { toLocalInput } from "./Publish";

const SITES: PostSite[] = ["instagram", "linkedin", "x"];
const LIMIT: Record<PostSite, number> = { x: 280, instagram: 2200, linkedin: 3000 };
const lengthFor = (site: PostSite, s: string) => (site === "x" ? xLength(s) : [...s].length);
const nextHour = () => {
  const d = new Date(Date.now() + 3_600_000);
  d.setMinutes(0, 0, 0);
  return d.getTime();
};

interface Pick {
  accountId: number;
  at: string;
}

export function DraftEditor({ id }: { id: number | null }) {
  const connectors = useApi<ConnectorInfo[]>("/api/connectors");
  const existing = useApi<Draft>(id ? `/api/drafts/${id}` : null, [id]);
  const [caption, setCaption] = useState("");
  const [overrides, setOverrides] = useState<Partial<Record<PostSite, string>>>({});
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [problems, setProblems] = useState<{ targetId: number; problems: string[] }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!id);
  const [fromStudio, setFromStudio] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const studio = existing.data?.studio ?? null;
  // Drafts made from Studio can have their caption written again by the project's model.
  const generate = async (tagsOnly = false) => {
    if (!studio) return;
    if (!tagsOnly && (caption.trim() || overrides.x?.trim()) && !confirm("Replace the caption and the X caption with a newly generated one?")) return;
    setGenerating(true);
    setSuggesting(tagsOnly);
    setError(null);
    try {
      const url = `/api/studio/projects/${studio.projectId}/caption`;
      if (tagsOnly) {
        const r = await api.post<HashtagSuggestions>(url, { key: studio.key, mode: "hashtags", caption, xCaption: overrides.x ?? caption });
        const inheritingSites = chosenSites.filter((site) => overrides[site] == null);
        setCaption((c) => appendHashtags(c, inheritingSites.includes("x") ? r.xHashtags : r.hashtags, inheritingSites));
        setOverrides((o) => {
          const next = { ...o };
          for (const site of SITES) {
            if (o[site] != null) next[site] = appendHashtags(o[site], site === "x" ? r.xHashtags : r.hashtags, site);
          }
          return next;
        });
      } else {
        const r = await api.post<{ caption: string; xCaption: string }>(url, { key: studio.key });
        setCaption(r.caption);
        setOverrides((o) => ({ ...o, x: r.xCaption }));
      }
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "The Studio project this draft came from was deleted, so its caption can't be generated." : (e as Error).message);
    } finally {
      setGenerating(false);
      setSuggesting(false);
    }
  };

  useEffect(() => {
    const d = existing.data;
    if (!d || loaded) return;
    setCaption(d.caption);
    setMedia(d.media);
    setPicks(d.targets.filter((t) => t.status !== "canceled").map((t) => ({ accountId: t.accountId, at: toLocalInput(t.scheduledAt) })));
    const o: Partial<Record<PostSite, string>> = { ...d.siteCaptions };
    for (const t of d.targets) if (t.captionOverride != null) o[t.platform] = t.captionOverride;
    setOverrides(o);
    setProblems(d.problems ?? []);
    setLoaded(true);
  }, [existing.data]);

  const accounts = useMemo(
    () =>
      (connectors.data ?? [])
        .filter((c) => SITES.includes(c.id as PostSite))
        .flatMap((c) => c.accounts.map((a) => ({ ...a, site: c.id as PostSite }))),
    [connectors.data],
  );
  const signedOut = accounts.filter((a) => !a.signedIn).map((a) => `${a.handle} (${POST_SITE_NAMES[a.site]})`);
  const sitesWithout = (connectors.data ?? []).filter((c) => SITES.includes(c.id as PostSite) && !c.accounts.length).map((c) => c.name);
  const siteOf = (accountId: number) => accounts.find((a) => a.id === accountId)?.site ?? existing.data?.targets.find((t) => t.accountId === accountId)?.platform;
  const chosenSites = [...new Set(picks.map((p) => siteOf(p.accountId)).filter((s): s is PostSite => !!s))];
  const locked = !!existing.data?.targets.some((t) => ["posting", "posted", "unsure"].includes(t.status));
  const wasApproved = existing.data?.status === "approved";

  const toggle = (accountId: number) =>
    setPicks((ps) => (ps.some((p) => p.accountId === accountId) ? ps.filter((p) => p.accountId !== accountId) : [...ps, { accountId, at: ps[0]?.at ?? toLocalInput(nextHour()) }]));

  const addFiles = async (files: FileList | File[]) => {
    setError(null);
    for (const f of Array.from(files)) {
      setBusy(`Uploading ${f.name}…`);
      try {
        const m = await uploadMedia(f);
        setMedia((ms) => [...ms, m]);
      } catch (e) {
        setError((e as Error).message);
      }
    }
    setBusy(null);
  };
  const move = (i: number, by: number) =>
    setMedia((ms) => {
      const next = [...ms];
      const [m] = next.splice(i, 1);
      next.splice(Math.min(Math.max(i + by, 0), next.length), 0, m);
      return next;
    });

  const body = () => ({
    caption,
    siteCaptions: Object.fromEntries(Object.entries(overrides).filter(([, t]) => t != null)),
    mediaIds: media.map((m) => m.id),
    targets: picks.map((p) => {
      const site = siteOf(p.accountId)!;
      return { accountId: p.accountId, scheduledAt: new Date(p.at).getTime(), ...(overrides[site] != null && { captionOverride: overrides[site] }) };
    }),
  });

  const save = async (approve: boolean) => {
    setError(null);
    setBusy(approve ? "Approving…" : "Saving…");
    try {
      const saved = id ? await api.put<Draft>(`/api/drafts/${id}`, body()) : await api.post<Draft>("/api/drafts", body());
      setProblems(saved.problems ?? []);
      if (approve) {
        await api.post(`/api/drafts/${saved.id}/approve`);
        go("publish");
        return;
      }
      if (!id) go(`publish/${saved.id}`);
      else await existing.reload();
    } catch (e) {
      if (e instanceof ApiError && e.body?.problems) setProblems(e.body.problems);
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // What each site would say right now, before saving.
  const livePreview = chosenSites.map((site) => {
    const text = overrides[site] ?? caption;
    return { site, text, len: lengthFor(site, text), issues: checkTarget(site, { caption: text, media }) };
  });
  const serverProblems = problems.flatMap((p) => p.problems);
  const blocking = livePreview.some((p) => p.issues.length) || !picks.length || picks.some((p) => !p.at);

  if (id && !loaded) return <PageHead title="Draft" />;
  if (!id && fromStudio)
    return (
      <>
        <PageHead title="New drafts from Studio" actions={<a className="button quiet" href="#/publish">Back to Publish</a>}>
          Tick finished pieces from your Studio projects. Each one becomes its own draft.
        </PageHead>
        <StudioPicker onCancel={() => setFromStudio(false)} />
      </>
    );
  return (
    <>
      <PageHead
        title={id ? "Edit draft" : "New draft"}
        actions={
          <>
            {id && !locked && (
              <button
                type="button"
                className="quiet danger"
                disabled={!!busy}
                onClick={async () => {
                  if (!confirm(wasApproved ? "Delete this draft? Its scheduled posts are canceled. This can't be undone." : "Delete this draft? This can't be undone.")) return;
                  try {
                    await api.del(`/api/drafts/${id}`);
                    go("publish");
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Delete draft
              </button>
            )}
            <a className="button quiet" href="#/publish">Back to Publish</a>
          </>
        }
      >
        Approve a draft once. It then goes out at each account's time exactly as approved.
      </PageHead>
      <ErrorNote error={error} />
      {locked && <p className="notice warn">Part of this draft is already posted, so it can't be changed. Make a new draft instead.</p>}
      {wasApproved && !locked && <p className="notice">This draft is approved. Saving any change takes the approval away until you approve it again.</p>}

      <fieldset className="editor" disabled={locked}>
        <section className="panel stack">
          <div className="row">
            <h2 className="grow">Media</h2>
            {!id && !media.length && (
              <button type="button" onClick={() => setFromStudio(true)}>
                Choose from Studio
              </button>
            )}
          </div>
          <label
            className="dropzone"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void addFiles(e.dataTransfer.files);
            }}
          >
            <input type="file" multiple accept="image/jpeg,image/png,image/gif,video/mp4,video/quicktime" onChange={(e) => e.target.files && void addFiles(e.target.files)} />
            <span>Drop images, a GIF or a video here, or choose files. JPEG, PNG, GIF, MP4 or MOV.</span>
          </label>
          {media.length > 0 && (
            <ol className="media-strip">
              {media.map((m, i) => (
                <li key={`${m.id}-${i}`}>
                  {m.kind === "image" ? <img src={`/api/media/${m.id}`} alt={m.name ?? `Item ${i + 1}`} /> : <video src={`/api/media/${m.id}`} muted preload="metadata" />}
                  <div className="row media-actions">
                    <button type="button" className="quiet" aria-label={`Move item ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>←</button>
                    <span className="faint">{i + 1}</span>
                    <button type="button" className="quiet" aria-label={`Move item ${i + 1} later`} disabled={i === media.length - 1} onClick={() => move(i, 1)}>→</button>
                    <button type="button" className="quiet" aria-label={`Remove item ${i + 1}`} onClick={() => setMedia((ms) => ms.filter((_, j) => j !== i))}>Remove</button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="panel stack">
          <div className="row">
            <h2 className="grow">Caption</h2>
            {studio && (
              <>
                <button type="button" disabled={generating || !!busy} onClick={() => void generate(true)}>{suggesting ? "Suggesting…" : "Suggest hashtags"}</button>
                <button type="button" disabled={generating || !!busy} onClick={() => void generate()}>{generating && !suggesting ? "Generating…" : "Generate caption"}</button>
              </>
            )}
          </div>
          <textarea disabled={generating} className="caption" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Write the caption" rows={6} />
          {studio && <p className="faint">Generate a caption with relevant hashtags, or suggest hashtags while keeping your wording. Edit or remove tags directly in the captions. Existing X overrides use up to two tags. Without an override, X keeps following the main caption. Suggestions respect every selected site that inherits the main caption; tags that won't fit are skipped.</p>}
          {studio && !chosenSites.includes("x") && (
            <label className="stack">X caption
              <textarea disabled={generating} value={overrides.x ?? caption} onChange={(e) => setOverrides((o) => ({ ...o, x: e.target.value }))} rows={3} />
              <span className={xLength(overrides.x ?? caption) > 280 ? "over" : "faint"}>{xLength(overrides.x ?? caption)} / 280</span>
            </label>
          )}
          {livePreview.map(({ site, text, len, issues }) => (
            <div key={site} className="site-caption">
              <div className="row">
                <strong className="grow">{POST_SITE_NAMES[site]}</strong>
                <span className={len > LIMIT[site] ? "over" : "faint"}>
                  {len.toLocaleString()} / {LIMIT[site].toLocaleString()}
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={generating}
                    checked={overrides[site] != null}
                    onChange={(e) => setOverrides((o) => ({ ...o, [site]: e.target.checked ? caption : undefined }))}
                  />
                  Different caption
                </label>
              </div>
              {overrides[site] != null && (
                <textarea disabled={generating} value={text} onChange={(e) => setOverrides((o) => ({ ...o, [site]: e.target.value }))} rows={4} aria-label={`Caption for ${POST_SITE_NAMES[site]}`} />
              )}
              {issues.map((p) => (
                <p key={p} className="problem">{p}</p>
              ))}
            </div>
          ))}
        </section>

        <section className="panel stack">
          <h2>Accounts and times</h2>
          {(signedOut.length > 0 || sitesWithout.length > 0) && (
            <p className="faint">
              Not signed in: {[...signedOut, ...sitesWithout].join(", ")}. <a href="#/connectors">Sign in on Connectors</a>
            </p>
          )}
          <ul className="account-picks">
            {accounts.filter((a) => a.signedIn).map((a) => {
              const pick = picks.find((p) => p.accountId === a.id);
              return (
                <li key={a.id}>
                  <label className="check grow">
                    <input type="checkbox" disabled={generating} checked={!!pick} onChange={() => toggle(a.id)} />
                    <strong>{POST_SITE_NAMES[a.site]}</strong> <span className="muted">{a.handle}{a.kind === "company_page" ? " (page)" : ""}</span>
                  </label>
                  {pick && (
                    <input
                      type="datetime-local"
                      aria-label={`Time for ${a.handle}`}
                      value={pick.at}
                      onChange={(e) => setPicks((ps) => ps.map((p) => (p.accountId === a.id ? { ...p, at: e.target.value } : p)))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {serverProblems.length > 0 && (
          <div className="notice warn">
            {serverProblems.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        )}

        <div className="row editor-actions">
          <span className="faint grow">{busy ?? (blocking ? "Fix the problems above to approve." : "Times are this Mac's local time.")}</span>
          <button type="button" disabled={!!busy || generating} onClick={() => void save(false)}>Save draft</button>
          <button type="button" className="primary" disabled={!!busy || generating || blocking} onClick={() => void save(true)}>Approve</button>
        </div>
      </fieldset>
    </>
  );
}
