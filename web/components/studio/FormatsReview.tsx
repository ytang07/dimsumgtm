import { useState } from "react";
import { api, ApiError, PRESET_LABELS, type Diagram, type Infographic, type Output, type ProjectDetail, type Rule } from "../../api";
import { ErrorNote } from "../common";
import { Claims, type PassageLoader } from "./Claims";
import { PublishButton } from "./PublishButton";

type Props = { project: ProjectDetail; load: PassageLoader; onSavedRules: (rules: Rule[]) => void; onChanged: () => void };

const fileUrl = (project: ProjectDetail, o: Output) => `/api/studio/projects/${project.id}/outputs/${o.id}?v=${o.createdAt}`;

// A comment box that sends one redo, with its own busy state and error.
function RedoBox({ label, disabled, send }: { label: string; disabled: boolean; send: (comment: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return <button type="button" className="quiet" disabled={disabled} onClick={() => setOpen(true)}>Redo with a comment</button>;
  return (
    <form
      className="stack redo"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await send(text.trim());
          setOpen(false);
          setText("");
        } finally {
          setBusy(false);
        }
      }}
    >
      <textarea rows={3} aria-label={label} value={text} disabled={busy || disabled} autoFocus onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <button type="submit" className="primary" disabled={busy || disabled || !text.trim()}>{busy ? "Redoing…" : "Redo"}</button>
        <button type="button" className="quiet" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

const Issues = ({ issues }: { issues: string[] }) => (issues.length ? <>{issues.map((t, i) => <p key={i} className="problem">{t}</p>)}</> : null);

function InfographicSection({ project, info, load, act, locked }: Props & { info: Infographic; act: (fn: () => Promise<void>) => Promise<void>; locked: boolean }) {
  const pages = project.outputs.filter((o) => o.kind === "infographic");
  const atReview = project.state === "review";
  // `act` refetches the project afterwards.
  const keep = (point: number | "stat", claim: number) => act(async () => void (await api.post(`/api/studio/projects/${project.id}/infographic/keep`, { point, claim })));
  return (
    <section className="stack" aria-labelledby="infographic">
      <h3 id="infographic">Infographic</h3>
      {pages.length === 0 ? (
        <p className="faint">Not rendered yet.</p>
      ) : (
        <div className="animation-row">
          {pages.map((o) => (
            <figure key={o.id}>
              <a href={fileUrl(project, o)} target="_blank" rel="noreferrer"><img src={fileUrl(project, o)} alt={`Infographic, ${PRESET_LABELS[o.preset]}`} loading="lazy" /></a>
              <figcaption className="row"><strong>{PRESET_LABELS[o.preset]}</strong><a href={fileUrl(project, o)} download>Download</a><PublishButton projectId={project.id} outputIds={[o.id]} disabled={project.busy} /></figcaption>
            </figure>
          ))}
        </div>
      )}
      <Issues issues={info.issues} />
      <ol className="stack">
        {info.points.map((p, i) => (
          <li key={i} className="stack">
            <div><strong>{p.label}</strong> {p.text}</div>
            <Claims claims={p.claims} load={load} onKeep={atReview ? (c) => void keep(i, c) : undefined} keepDisabled={locked} />
          </li>
        ))}
      </ol>
      {info.stat && <Claims claims={info.stat.claims} load={load} onKeep={atReview ? (c) => void keep("stat", c) : undefined} keepDisabled={locked} />}
      {atReview && (
        <RedoBox
          label="What to change on the infographic"
          disabled={locked}
          send={(comment) => act(async () => {
            await api.post(`/api/studio/projects/${project.id}/infographic/redo`, { comment });
          })}
        />
      )}
    </section>
  );
}

function DiagramCard({ project, d, load, act, locked }: Props & { d: Diagram; act: (fn: () => Promise<void>) => Promise<void>; locked: boolean }) {
  const still = project.outputs.find((o) => o.kind === "diagram-still" && o.diagramN === d.n);
  const atReview = project.state === "review";
  const mine = project.outputs.filter((o) => o.diagramN === d.n);
  const sizes = [...new Set(mine.filter((o) => o.kind === "diagram-slide").map((o) => o.preset))];
  const media = mine.filter((o) => o.kind === "mp4" || o.kind === "gif");
  return (
    <li className="stack panel">
      <h4>Diagram post {d.n}: {d.title}{d.n === 1 && d.placeAfter != null ? <span className="tag">Also built into the carousel</span> : null}</h4>
      <p className="muted">{d.hook}</p>
      {(media.length > 0 || sizes.length > 0) && (
        <div className="row publish-row">
          <strong>Publish this diagram:</strong>
          {media.filter((o) => o.kind === "mp4").map((o) => (
            <PublishButton key={o.id} projectId={project.id} outputIds={[o.id]} label={`Video ${PRESET_LABELS[o.preset].split(" · ")[0]}`} disabled={project.busy} className="" />
          ))}
          {media.filter((o) => o.kind === "gif").map((o) => (
            <PublishButton key={o.id} projectId={project.id} outputIds={[o.id]} label="GIF" disabled={project.busy} className="" />
          ))}
          {sizes.map((preset) => (
            <PublishButton
              key={preset}
              projectId={project.id}
              outputIds={mine.filter((o) => o.kind === "diagram-slide" && o.preset === preset).sort((a, b) => (a.slideN ?? 0) - (b.slideN ?? 0)).map((o) => o.id)}
              label={`Slides ${PRESET_LABELS[preset].split(" · ")[0]}`}
              disabled={project.busy}
              className=""
            />
          ))}
        </div>
      )}
      {sizes.map((preset) => {
        const slides = mine.filter((o) => o.kind === "diagram-slide" && o.preset === preset).sort((a, b) => (a.slideN ?? 0) - (b.slideN ?? 0));
        const pdf = mine.find((o) => o.kind === "pdf" && o.preset === preset);
        return (
          <div key={preset} className="stack">
            <div className="row">
              <strong>{PRESET_LABELS[preset]}</strong>
              {pdf && <a className="button" href={fileUrl(project, pdf)} target="_blank" rel="noreferrer">PDF</a>}
            </div>
            <ol className={`slide-strip ${preset}`}>
              {slides.map((o, i) => (
                <li key={o.id}>
                  <a href={fileUrl(project, o)} target="_blank" rel="noreferrer"><img src={fileUrl(project, o)} alt={`Diagram ${d.n} post, slide ${i + 1}`} loading="lazy" /></a>
                  <span className="faint">{i === 0 ? "Cover" : i === slides.length - 1 ? "Closing" : `Step ${i}`}</span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
      {media.length > 0 && (
        <div className="animation-row">
          {media.map((o) => (
            <figure key={o.id}>
              {o.kind === "mp4" ? <video src={fileUrl(project, o)} controls loop muted playsInline preload="metadata" aria-label={`Diagram ${d.n} video, ${PRESET_LABELS[o.preset]}`} /> : <img src={fileUrl(project, o)} alt={`Diagram ${d.n} GIF`} loading="lazy" />}
              <figcaption className="row"><strong>{o.kind === "mp4" ? PRESET_LABELS[o.preset] : "GIF"}</strong><a href={fileUrl(project, o)} download>Download</a></figcaption>
              {o.note && <p className="problem">{o.note}</p>}
            </figure>
          ))}
        </div>
      )}
      <div className="animation-row">
        {still && (
          <figure>
            <img src={fileUrl(project, still)} alt={`Diagram ${d.n}, finished`} loading="lazy" />
            <figcaption>{d.sourceImageId != null ? "Redrawn" : "Built from the text"}</figcaption>
          </figure>
        )}
        {d.sourceImageId != null && (
          <figure>
            <img src={`/api/studio/images/${d.sourceImageId}`} alt={`The original figure for diagram ${d.n}`} loading="lazy" />
            <figcaption>The original figure</figcaption>
          </figure>
        )}
      </div>
      <Issues issues={d.issues} />
      <ol className="stack">
        {d.steps.map((s, i) => (
          <li key={i} className="stack">
            <span>{s.caption}</span>
            <Claims
              claims={[s.claim]}
              load={load}
              keepDisabled={locked}
              onKeep={atReview ? () => void act(async () => {
                await api.post(`/api/studio/projects/${project.id}/diagrams/${d.n}/steps/${i}/keep`);
              }) : undefined}
            />
          </li>
        ))}
      </ol>
      {(() => {
        const mp3 = mine.find((o) => o.kind === "mp3");
        return (
          <div className="stack">
            <strong>Narration</strong>
            {mp3 ? (
              <div className="row">
                <audio controls preload="none" src={fileUrl(project, mp3)} aria-label={`Diagram ${d.n} narration`} />
                <a href={fileUrl(project, mp3)} download>Download MP3</a>
              </div>
            ) : null}
            <ol className="faint">
              {[d.narration.intro, ...d.narration.steps, d.narration.outro].filter(Boolean).map((line, i) => <li key={i}>{line}</li>)}
            </ol>
          </div>
        );
      })()}
      <div className="stack">
        <strong>The answer</strong>
        <span>{d.answer}</span>
        <Claims
          claims={[d.answerClaim]}
          load={load}
          keepDisabled={locked}
          onKeep={atReview ? () => void act(async () => void (await api.post(`/api/studio/projects/${project.id}/diagrams/${d.n}/answer/keep`))) : undefined}
        />
      </div>
      {atReview && (
        <RedoBox
          label={`What to change on diagram ${d.n}`}
          disabled={locked}
          send={(comment) => act(async () => {
            await api.post(`/api/studio/projects/${project.id}/diagrams/${d.n}/redo`, { comment });
          })}
        />
      )}
    </li>
  );
}

// Check-in 3, after the carousel: the infographic, the diagram video and its diagrams, and keeping them in step with the slides.
export function FormatsReview(props: Props) {
  const { project } = props;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = busy || project.busy;
  const act = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && Array.isArray(e.body?.savedRules)) props.onSavedRules(e.body.savedRules);
    } finally {
      setBusy(false);
      props.onChanged();
    }
  };
  const derive = () => {
    // Update plans the diagrams and their narration again and voices it straight away, so say so first.
    const voiced = project.diagrams.some((d) => d.voice);
    if (voiced && !confirm("This plans the diagrams and their narration again from the current script and voices the new narration right away (your own lines are replaced, and ElevenLabs credits are spent). To review the narration first, redo a diagram with a comment instead. Go ahead?")) return;
    return act(async () => void (await api.post(`/api/studio/projects/${project.id}/derive`)));
  };
  const wants = project.formats.infographic || project.formats.diagram;
  const planned = !!project.infographic || project.diagrams.length > 0;
  // A video of all the diagrams together, from before each diagram got its own.
  const videos = project.outputs.filter((o) => o.format === "diagram" && o.diagramN == null && (o.kind === "mp4" || o.kind === "gif"));
  const earlier = project.outputs.filter((o) => o.format === "slides");
  const making = project.busy && !!project.progress && /^(Making the video|Making diagram post|Checking the diagrams|Fixing diagram|Rendering the infographic|Building the diagram|Voicing the narration)/.test(project.progress);
  const failed = !project.busy && project.progress?.startsWith("Video failed") ? project.progress : null;

  return (
    <section className="panel stack" aria-label="Infographic and diagrams">
      {!project.formats.carousel && project.state === "review" && (
        <div className="row">
          <h2 className="grow">Check-in 3 · Review</h2>
          <button type="button" className="primary" disabled={locked} onClick={() => void act(async () => void (await api.post(`/api/studio/projects/${project.id}/finish`)))}>Finish</button>
        </div>
      )}
      <ErrorNote error={error} />
      {project.derivedStale && (
        <div className="notice warn row">
          <span className="grow">The infographic and diagrams were made from an earlier script.</span>
          <button type="button" disabled={locked} onClick={() => void derive()}>Update infographic and diagrams</button>
        </div>
      )}
      {!planned && (
        <div className="row">
          <span className="grow faint">{wants ? "The infographic and diagrams haven't been made for this project yet." : "This project makes only the carousel."}</span>
          <button type="button" disabled={locked} onClick={() => void derive()}>Make infographic and diagrams</button>
        </div>
      )}
      {making && <p className="faint" role="status">{project.progress}…</p>}
      {project.voiceChars > 0 && <p className="faint">Voiced so far: {project.voiceChars.toLocaleString()} characters of ElevenLabs credit.</p>}
      {failed && <div className="notice warn">{failed}</div>}

      {project.infographic && <InfographicSection {...props} info={project.infographic} act={act} locked={locked} />}

      {project.diagrams.length > 0 && (
        <section className="stack" aria-labelledby="diagrams">
          <h3 id="diagrams">Diagram posts and videos</h3>
          {videos.length > 0 && (
            <details>
            <summary>Earlier video (all diagrams together)</summary>
            <div className="animation-row">
              {videos.map((o) => (
                <figure key={o.id}>
                  {o.kind === "mp4" ? <video src={fileUrl(project, o)} controls loop muted playsInline preload="metadata" aria-label={`Video, ${PRESET_LABELS[o.preset]}`} /> : <img src={fileUrl(project, o)} alt="GIF of the first diagram" loading="lazy" />}
                  <figcaption className="row"><strong>{o.kind === "mp4" ? PRESET_LABELS[o.preset] : "GIF"}</strong><a href={fileUrl(project, o)} download>Download</a>{o.kind === "mp4" && <PublishButton projectId={project.id} outputIds={[o.id]} disabled={project.busy} />}</figcaption>
                  {o.note && <p className="problem">{o.note}</p>}
                </figure>
              ))}
            </div>
            </details>
          )}
          <ol className="stack diagrams">
            {project.diagrams.map((d) => <DiagramCard key={d.n} {...props} d={d} act={act} locked={locked} />)}
          </ol>
        </section>
      )}

      {earlier.length > 0 && (
        <details>
          <summary>Earlier slide animation</summary>
          <div className="animation-row">
            {earlier.map((o) => (
              <figure key={o.id}>
                {o.kind === "mp4" ? <video src={fileUrl(project, o)} controls loop muted playsInline preload="metadata" /> : <img src={fileUrl(project, o)} alt="Earlier slide animation" />}
              </figure>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
