import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, PRESET_LABELS, WORKING_STATES, type GlossedPassage, type Model, type ProjectDetail, type Rule, type SourceDetail } from "../api";
import { ErrorNote, PageHead } from "../components/common";
import { Angles } from "../components/studio/Angles";
import { CarouselCheckin } from "../components/studio/CarouselCheckin";
import { FormatsReview } from "../components/studio/FormatsReview";
import { ReviewCheckin } from "../components/studio/ReviewCheckin";
import { SavedRules } from "../components/studio/SavedRules";
import { ScriptCheckin } from "../components/studio/ScriptCheckin";
import type { FigureOption } from "../components/studio/SlideRow";
import { StageTracker } from "../components/studio/StageTracker";
import { go, useApi } from "../hooks";

const KIND: Record<SourceDetail["kind"], string> = { blog: "Blog", arxiv: "arXiv", file: "File" };
const WORKING_NOTE: Partial<Record<ProjectDetail["state"], string>> = {
  reading: "Reading your sources and finding angles…",
  scripting: "Writing the script…",
  deriving: "Planning and checking the diagrams and the infographic…",
  rendering: "Rendering the carousel, with its diagram build-up…",
  producing: "Making the diagram posts, the videos and the infographic…",
};
const POLL_MS = 1500;
const PREVIEW_POLL_MS = 3000;
const PREVIEW_WAIT_MS = 3 * 60_000;
const LEAVE = "You have unsaved edits to the script. Leave without saving them?";

export function StudioProject({ id }: { id: number }) {
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [kick, setKick] = useState(0);
  const [sources, setSources] = useState<SourceDetail[]>([]);
  const [savedRules, setSavedRules] = useState<Rule[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const models = useApi<Model[]>("/api/models");
  const latest = useRef<ProjectDetail | null>(null);
  // When an edit here last changed the script, so new previews are on their way.
  const changedAt = useRef<number | null>(null);
  const dirty = useRef(false);
  const passages = useRef(new Map<number, Promise<GlossedPassage>>());

  const show = (d: ProjectDetail) => {
    latest.current = d;
    setData(d);
  };
  const patch = (p: Partial<ProjectDetail>) => latest.current && show({ ...latest.current, ...p });

  // Previews render in the background once the script is written or changed: wait for every slide's, newer than the last change.
  const previewsPending = (d: ProjectDetail) => {
    const since = Math.max(changedAt.current ?? 0, d.updatedAt);
    if (d.state !== "script" || d.progress?.startsWith("Previews failed") || Date.now() - since > PREVIEW_WAIT_MS) return false;
    const at = new Map(d.outputs.filter((o) => o.kind === "preview").map((o) => [o.slideN, o.createdAt]));
    return d.slides.some((s) => !at.has(s.n) || (changedAt.current != null && at.get(s.n)! < changedAt.current));
  };

  // Polls while the project is working (or previews are on their way); a failed request doesn't stop it.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const d = await api.get<ProjectDetail>(`/api/studio/projects/${id}`);
        if (!alive) return;
        show(d);
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError((e as Error).message);
      }
      const d = latest.current;
      if (!d) return;
      const delay = WORKING_STATES.includes(d.state) || d.busy ? POLL_MS : previewsPending(d) ? PREVIEW_POLL_MS : null;
      if (delay != null) timer = setTimeout(run, delay);
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, kick]);
  const refresh = () => setKick((k) => k + 1);

  const sourceKey = data?.sourceIds.join(",") ?? "";
  useEffect(() => {
    if (!sourceKey) return;
    let alive = true;
    void Promise.all(sourceKey.split(",").map((s) => api.get<SourceDetail>(`/api/studio/sources/${s}`).catch(() => null))).then((r) => alive && setSources(r.filter((x): x is SourceDetail => !!x)));
    return () => {
      alive = false;
    };
  }, [sourceKey]);

  // Unsaved script edits: warn on closing the tab and on in-app navigation.
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // Capture runs before the router's own listener, so a "stay" can stop it.
    const hash = (e: HashChangeEvent) => {
      if (!dirty.current || confirm(LEAVE)) return;
      e.stopImmediatePropagation();
      history.replaceState(null, "", e.oldURL);
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("hashchange", hash, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("hashchange", hash, true);
    };
  }, []);

  const images = useMemo<FigureOption[]>(() => {
    const all = sources.flatMap((s) => s.images.map((im) => ({ ...im, sourceTitle: s.title || s.origin })));
    return [...all.filter((im) => im.slideWorthy), ...all.filter((im) => !im.slideWorthy)];
  }, [sources]);

  const modelId = data?.modelId;
  const loadPassage = useCallback((pid: number) => {
    const cache = passages.current;
    if (!cache.has(pid)) {
      const p = api.get<GlossedPassage>(`/api/studio/passages/${pid}${modelId != null ? `?modelId=${modelId}` : ""}`);
      p.catch(() => cache.delete(pid));
      cache.set(pid, p);
    }
    return cache.get(pid)!;
  }, [modelId]);

  const addRules = (rules: Rule[]) => rules.length && setSavedRules((r) => [...r.filter((x) => !rules.some((y) => y.id === x.id)), ...rules]);

  if (!data) {
    return (
      <>
        <PageHead title="Studio" />
        {error ? <ErrorNote error={error} /> : <p className="faint">Loading…</p>}
        <p><a href="#/studio">Back to projects</a></p>
      </>
    );
  }

  const retry = async () => {
    setActionError(null);
    setRetrying(true);
    try {
      await api.post(`/api/studio/projects/${data.id}/retry`);
      refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setRetrying(false);
    }
  };
  const model = models.data?.find((m) => m.id === data.modelId);
  const working = WORKING_STATES.includes(data.state);

  return (
    <>
      <p className="crumb"><a href="#/studio">← Projects</a></p>
      <PageHead
        title={data.title}
        actions={
          <button
            type="button"
            className="quiet danger"
            disabled={data.busy || WORKING_STATES.includes(data.state)}
            onClick={async () => {
              if (!confirm(`Delete "${data.title}" and all its rendered files? Drafts you made from it stay. This can't be undone.`)) return;
              try {
                await api.del(`/api/studio/projects/${data.id}`);
                go("studio");
              } catch (e) {
                setDeleteError((e as Error).message);
              }
            }}
          >
            Delete project
          </button>
        }
      />
      <ErrorNote error={deleteError} />
      <section className="project-head stack">
        <div className="row">
          <span className="faint">Sources</span>
          {sources.map((s) => (
            <a key={s.id} className="tag" href={s.kind === "file" ? undefined : s.origin} target="_blank" rel="noreferrer" title={s.origin}>
              {s.mine ? "Mine" : KIND[s.kind]}: {s.title || s.origin}
            </a>
          ))}
          <span className="faint">Sizes</span>
          {data.presets.map((p) => <span key={p} className="tag">{PRESET_LABELS[p]}</span>)}
          {model && <span className="faint">Model: {model.name}</span>}
        </div>
        <StageTracker state={data.state} failedFrom={data.failedFrom} />
      </section>
      <ErrorNote error={error} />

      <div className="stack">
        {working && (
          <section className="panel working" role="status" aria-live="polite">
            <span className="dot running" aria-hidden="true" />
            <div>
              <p>{WORKING_NOTE[data.state]}</p>
              {data.progress && <p className="faint">{data.progress}</p>}
            </div>
          </section>
        )}
        {data.state === "failed" && (
          <div className="notice fail stack" role="alert">
            <p>{data.error ?? "Something went wrong."}</p>
            {actionError && <p>Retry didn't start: {actionError}</p>}
            <div>
              <button type="button" className="primary" disabled={retrying} onClick={() => void retry()}>{retrying ? "Retrying…" : "Retry"}</button>
            </div>
          </div>
        )}
        {data.state === "angles" && <Angles project={data} onDone={(rules) => { addRules(rules); refresh(); }} />}
        {data.state === "script" && (
          <ScriptCheckin
            project={data}
            images={images}
            load={loadPassage}
            onSlides={(slides, changed, since) => {
              patch({ slides });
              if (changed) {
                changedAt.current = since;
                refresh();
              }
            }}
            onSavedRules={addRules}
            onApproved={refresh}
            onDirty={(d) => {
              dirty.current = d;
            }}
          />
        )}
        {data.state === "carousel" && <CarouselCheckin project={data} onSavedRules={addRules} onContinued={refresh} />}
        {(data.state === "review" || data.state === "done") && (
          <>
            {data.busy && data.progress && (
              <section className="panel working" role="status" aria-live="polite">
                <span className="dot running" aria-hidden="true" />
                <p>{data.progress}</p>
              </section>
            )}
            {data.formats.carousel && (
              <ReviewCheckin
                key={data.presets.join(",")}
                project={data}
                onRedone={(slides, outputs) => patch({ slides, outputs })}
                onSavedRules={addRules}
                onChanged={refresh}
                onBranched={(b) => go(`studio/${b}`)}
              />
            )}
            <FormatsReview project={data} load={loadPassage} onSavedRules={addRules} onChanged={refresh} />
          </>
        )}
        <SavedRules rules={savedRules} onUndone={(rid) => setSavedRules((r) => r.filter((x) => x.id !== rid))} />
      </div>
    </>
  );
}
