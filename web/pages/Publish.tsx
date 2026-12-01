import { useEffect, useState } from "react";
import { api, POST_SITE_NAMES, type Draft, type Target } from "../api";
import { ErrorNote, PageHead, Status } from "../components/common";
import { go, useApi } from "../hooks";

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (t: number) => {
  const d = new Date(t);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
};
const firstLine = (s: string) => s.split("\n").find((l) => l.trim()) ?? "";
export const toLocalInput = (t: number) => {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Not approved",
  scheduled: "Scheduled",
  posting: "Posting now",
  posted: "Posted",
  failed: "Failed",
  missed: "Missed",
  unsure: "Check the site",
  canceled: "Canceled",
};
const DOT: Record<string, string> = { scheduled: "running", posting: "running", posted: "done", failed: "failed", missed: "stopped", unsure: "stopped", canceled: "idle", pending: "idle" };

export function Thumb({ draft }: { draft: Draft }) {
  const m = draft.media[0];
  if (!m) return <div className="thumb text">Aa</div>;
  if (m.kind === "image") return <img className="thumb" src={`/api/media/${m.id}`} alt="" />;
  if (m.kind === "video") return <video className="thumb" src={`/api/media/${m.id}`} muted preload="metadata" />;
  return <div className="thumb text">PDF</div>;
}

type Row = Target & { draft: Draft };

export function Publish() {
  const drafts = useApi<Draft[]>("/api/drafts");
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<number | null>(null);
  const [when, setWhen] = useState("");

  useEffect(() => {
    const t = setInterval(() => void drafts.reload(), 15_000);
    return () => clearInterval(t);
  }, []);

  const rows: Row[] = (drafts.data ?? []).flatMap((d) => d.targets.map((t) => ({ ...t, draft: d })));
  const attention = rows.filter((r) => ["missed", "failed", "unsure"].includes(r.status)).sort((a, b) => b.scheduledAt - a.scheduledAt);
  const queue = rows.filter((r) => r.status === "scheduled" || r.status === "posting").sort((a, b) => a.scheduledAt - b.scheduledAt);
  const history = rows.filter((r) => r.status === "posted" || r.status === "canceled").sort((a, b) => b.scheduledAt - a.scheduledAt).slice(0, 30);
  const unapproved = (drafts.data ?? []).filter((d) => d.status === "draft");

  const act = async (fn: () => Promise<unknown>) => {
    try {
      setError(null);
      await fn();
      await drafts.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const groups = new Map<string, Row[]>();
  for (const r of queue) groups.set(day(r.scheduledAt), [...(groups.get(day(r.scheduledAt)) ?? []), r]);

  const actions = (r: Row) => (
    <div className="row post-actions">
      {rescheduling === r.id ? (
        <>
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="New time" />
          <button className="primary" disabled={!when} onClick={() => act(() => api.post(`/api/targets/${r.id}/reschedule`, { at: new Date(when).getTime() })).then(() => setRescheduling(null))}>
            Save time
          </button>
          <button className="quiet" onClick={() => setRescheduling(null)}>Cancel</button>
        </>
      ) : r.status === "unsure" ? (
        <>
          <span className="faint">Did it go out?</span>
          <button onClick={() => act(() => api.post(`/api/targets/${r.id}/resolve`, { status: "posted" }))}>It's posted</button>
          <button onClick={() => act(() => api.post(`/api/targets/${r.id}/resolve`, { status: "failed" }))}>It isn't</button>
        </>
      ) : (
        <>
          {r.status !== "posting" && (
            <button onClick={() => confirm(`Post to ${POST_SITE_NAMES[r.platform]} (${r.handle}) now?`) && act(() => api.post(`/api/targets/${r.id}/post-now`))}>Post now</button>
          )}
          {r.status !== "posting" && (
            <button
              onClick={() => {
                setRescheduling(r.id);
                setWhen(toLocalInput(Math.max(r.scheduledAt, Date.now() + 3_600_000)));
              }}
            >
              Reschedule
            </button>
          )}
          {r.status !== "posting" && <button className="quiet" onClick={() => confirm("Cancel this post?") && act(() => api.post(`/api/targets/${r.id}/cancel`))}>Cancel</button>}
        </>
      )}
    </div>
  );

  const line = (r: Row, withActions: boolean) => (
    <li key={r.id} className="post-row">
      <span className="when">{time(r.scheduledAt)}</span>
      <Thumb draft={r.draft} />
      <div className="what">
        <div className="row" style={{ gap: 8 }}>
          <strong>{POST_SITE_NAMES[r.platform]}</strong>
          <span className="muted">{r.handle}</span>
          <Status value={DOT[r.status] ?? "idle"} label={STATUS_LABEL[r.status]} />
        </div>
        <p className="caption-line">{firstLine(r.caption) || <span className="faint">No caption</span>}</p>
        {r.error && <p className="faint">{r.error}</p>}
        {(r.screenshotBefore || r.screenshotAfter) && (
          <p className="faint">
            Screenshots: {r.screenshotBefore && <a href={r.screenshotBefore} target="_blank" rel="noreferrer">before posting</a>}
            {r.screenshotBefore && r.screenshotAfter && ", "}
            {r.screenshotAfter && <a href={r.screenshotAfter} target="_blank" rel="noreferrer">after</a>}
          </p>
        )}
        {r.postUrl && (
          <a href={r.postUrl} target="_blank" rel="noreferrer">
            Open the post
          </a>
        )}
        <a className="faint" href={`#/publish/${r.draftId}`}>View draft</a>
      </div>
      {withActions && actions(r)}
    </li>
  );

  return (
    <>
      <PageHead title="Publish" actions={<button className="primary" onClick={() => go("publish/new")}>New draft</button>}>
        Approved posts go out at their scheduled time from this Mac.
      </PageHead>
      <ErrorNote error={error} />
      <p className="notice awake">
        Keep Agent Hub running and the Mac awake at post time. Agent Hub stops idle sleep for the hour before a post, but it can't wake a sleeping Mac or keep it awake with the lid closed on battery. A post more than 15 minutes late waits for you.
      </p>

      {attention.length > 0 && (
        <section className="section">
          <h2>Needs you</h2>
          <ul className="post-list">{attention.map((r) => line(r, true))}</ul>
        </section>
      )}

      <section className="section">
        <h2>Scheduled</h2>
        {queue.length ? (
          [...groups.entries()].map(([label, items]) => (
            <div key={label} className="day">
              <h3>{label}</h3>
              <ul className="post-list">{items.map((r) => line(r, true))}</ul>
            </div>
          ))
        ) : (
          <div className="empty">
            Nothing scheduled. <a href="#/publish/new">Create a draft</a>
          </div>
        )}
      </section>

      {unapproved.length > 0 && (
        <section className="section">
          <h2>Drafts</h2>
          <ul className="post-list">
            {unapproved.map((d) => (
              <li key={d.id} className="post-row">
                <span className="when">{d.targets[0] ? time(d.targets[0].scheduledAt) : "—"}</span>
                <Thumb draft={d} />
                <div className="what">
                  <strong>{d.targets.map((t) => POST_SITE_NAMES[t.platform]).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "No accounts yet"}</strong>
                  <p className="caption-line">{firstLine(d.caption) || <span className="faint">No caption</span>}</p>
                </div>
                <div className="row post-actions">
                  <a className="button" href={`#/publish/${d.id}`}>Edit and approve</a>
                  <button type="button" className="quiet danger" onClick={() => confirm("Delete this draft? This can't be undone.") && void act(() => api.del(`/api/drafts/${d.id}`))}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.length > 0 && (
        <section className="section">
          <h2>History</h2>
          <ul className="post-list">{history.map((r) => line(r, false))}</ul>
        </section>
      )}
    </>
  );
}
