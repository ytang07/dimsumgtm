import { useEffect, useState } from "react";
import { api, PLATFORM_NAMES, POST_SITE_NAMES, when, type Target, type ConnectorInfo, type Model, type Overview, type Run, type SavedRequest } from "../api";
import { ErrorNote, ModelSelect, PageHead, Status } from "../components/common";
import { go, useApi } from "../hooks";

export function Dashboard() {
  const overview = useApi<Overview>("/api/overview");
  const connectors = useApi<ConnectorInfo[]>("/api/connectors");
  const models = useApi<Model[]>("/api/models");
  const runs = useApi<Run[]>("/api/runs");
  const saved = useApi<SavedRequest[]>("/api/saved-requests");
  const queue = useApi<Target[]>("/api/queue");
  const nextPost = (queue.data ?? []).filter((t) => t.status === "scheduled").sort((a, b) => a.scheduledAt - b.scheduledAt)[0];
  const needsYou = (queue.data ?? []).filter((t) => ["missed", "failed", "unsure"].includes(t.status)).length;
  const [modelId, setModelId] = useState<number | null>(null);
  const [request, setRequest] = useState("");
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<"me" | "partner">("me");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setInterval(() => {
      void overview.reload();
      void runs.reload();
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const noModels = models.data && !models.data.length;
  const accounts = (connectors.data ?? []).flatMap((c) => c.accounts.map((a) => ({ ...a, connector: c })));
  const collectable = accounts.filter((a) => a.included && a.connector.enabled && a.signedIn);

  const collect = async () => {
    if (!modelId) return;
    setBusy(true);
    setError(null);
    try {
      const { runId } = await api.post<{ runId: number }>("/api/collect", { modelId, ...(query.trim() && { query: query.trim() }) });
      go(`runs/${runId}`);
    } catch (e: any) {
      if (e.body?.runId) go(`runs/${e.body.runId}`);
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const writeReport = async () => {
    if (!modelId) return;
    setBusy(true);
    setError(null);
    try {
      const { runId } = await api.post<{ runId: number }>("/api/reports", { modelId, request, audience });
      go(`runs/${runId}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const o = overview.data;
  const setup = !!o && !o.posts;
  return (
    <>
      <PageHead title="Dashboard">Collect numbers from your accounts, then ask for the report you need.</PageHead>
      <ErrorNote error={error} />
      {noModels && !!o?.posts && (
        <div className="notice warn" style={{ marginBottom: 20 }}>
          Add a model before running anything. <a href="#/models">Add a model</a>
        </div>
      )}

      {setup ? (
        <Setup
          modelPicker={models.data?.length ? <ModelSelect models={models.data} value={modelId} onChange={setModelId} /> : null}
          hasModel={!!models.data?.length}
          hasAccounts={collectable.length > 0}
          runningCollect={o.runningCollect}
          canCollect={!!modelId && !busy && collectable.length > 0}
          onCollect={collect}
        />
      ) : (
        <section className="panel composer stack">
          <label htmlFor="req" className="faint">What should the report cover?</label>
          <textarea
            id="req"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            placeholder="Top LinkedIn posts about AI agents over the last 90 days, by topic"
          />
          <div className="row controls">
            {models.data && models.data.length > 0 && <ModelSelect models={models.data} value={modelId} onChange={setModelId} />}
            <div className="field">
              <span className="faint">Audience</span>
              <div className="segmented" role="group" aria-label="Audience">
                <button type="button" aria-pressed={audience === "me"} onClick={() => setAudience("me")}>For me</button>
                <button type="button" aria-pressed={audience === "partner"} onClick={() => setAudience("partner")}>For a partner</button>
              </div>
            </div>
            {saved.data && saved.data.length > 0 && (
              <label className="field">
                Saved requests
                <select
                  value=""
                  onChange={(e) => {
                    const s = saved.data!.find((x) => x.id === Number(e.target.value));
                    if (s) {
                      setRequest(s.request);
                      setAudience(s.audience);
                    }
                  }}
                >
                  <option value="">Choose…</option>
                  {saved.data.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="grow" />
            <button className="primary" disabled={!modelId || busy} onClick={writeReport}>
              Write report
            </button>
          </div>
          {!request && <p className="faint">Leave it empty for the standard report: top posts overall and by topic for the last 28 days, followers, and a platform comparison.</p>}
        </section>
      )}

      {!(setup && !accounts.length) && (
      <section className="section">
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 className="grow">Accounts</h2>
          <span className="faint">Last collected {when(o?.lastCollectedAt)}</span>
          {setup ? null : o?.runningCollect ? (
            <a className="button" href={`#/runs/${o.runningCollect}`}>Watch collection</a>
          ) : (
            <>
              <input
                className="collect-query"
                aria-label="Only collect posts that mention"
                placeholder="Only posts mentioning… (optional)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && collectable.length && modelId && !busy && collect()}
              />
              <button disabled={!modelId || busy || !collectable.length} title={collectable.length ? undefined : "No signed-in accounts"} onClick={collect}>
                {query.trim() ? "Collect matching posts" : "Collect now"}
              </button>
            </>
          )}
        </div>
        {accounts.length ? (
          <div className="accounts-strip">
            {accounts.map((a) => (
              <div key={a.id}>
                <span className="platform">{PLATFORM_NAMES[a.platform] ?? a.platform}</span>
                <span className="muted">{a.handle}{a.kind === "company_page" ? " (page)" : ""}</span>
                <Status value={a.included ? (a.connector.logins.find((l) => l.id === a.loginId)?.status ?? "signed_out") : "stopped"} label={a.included ? undefined : "excluded"} />
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            No accounts yet. Sign in to your sites in the agent's browser. <a href="#/connectors">Open connectors</a>
          </div>
        )}
        {o && o.posts > 0 && (
          <div className="figures" style={{ marginTop: 16 }}>
            <div><b>{o.posts}</b><span className="faint">posts stored</span></div>
            <div><b>{o.reports}</b><span className="faint">reports</span></div>
            <div><b>{o.untagged}</b><span className="faint">posts without a topic</span></div>
            {o.suggestedTopics > 0 && <div><b>{o.suggestedTopics}</b><a className="faint" href="#/topics">topics to review</a></div>}
          </div>
        )}
      </section>

      )}

      {(nextPost || needsYou > 0) && (
        <section className="section">
          <h2>Publishing</h2>
          <p className="muted">
            {nextPost && (
              <>
                Next post: {POST_SITE_NAMES[nextPost.platform]} ({nextPost.handle}),{" "}
                {new Date(nextPost.scheduledAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}.{" "}
              </>
            )}
            {needsYou > 0 && <>{needsYou} post{needsYou === 1 ? "" : "s"} need you. </>}
            <a href="#/publish">Open Publish</a>
          </p>
        </section>
      )}

      {!(setup && !runs.data?.length) && (
        <section className="section">
          <h2>Recent runs</h2>
          <RunTable runs={(runs.data ?? []).slice(0, 6)} />
        </section>
      )}
    </>
  );
}

function Setup(props: {
  modelPicker: React.ReactNode;
  hasModel: boolean;
  hasAccounts: boolean;
  runningCollect: number | null;
  canCollect: boolean;
  onCollect: () => void;
}) {
  const steps = [
    {
      done: props.hasModel,
      title: "Connect a model",
      body: props.hasModel ? "The agent reads pages and writes reports with it." : <>Add Claude or Azure OpenAI. <a href="#/models">Open models</a></>,
    },
    {
      done: props.hasAccounts,
      title: "Sign in to your sites",
      body: props.hasAccounts
        ? "Accounts found. Untick any you don't want collected on the Connectors page."
        : <>Sign in once in the agent's Chrome window, then press Check. <a href="#/connectors">Open connectors</a></>,
    },
    {
      done: false,
      title: "Collect your numbers",
      body: "The first run reads the last 90 days, slowly, so it can take a while.",
      action: props.runningCollect ? (
        <a className="button" href={`#/runs/${props.runningCollect}`}>Watch collection</a>
      ) : (
        <button className="primary" disabled={!props.canCollect} onClick={props.onCollect}>Collect now</button>
      ),
    },
  ];
  const current = steps.findIndex((st) => !st.done);
  return (
    <section className="panel setup">
      <div className="row setup-head">
        <h2 className="grow">Set up your first report</h2>
        {props.modelPicker}
      </div>
      <ol>
        {steps.map((st, i) => (
          <li key={st.title} className={st.done ? "done" : i === current ? "current" : ""}>
            <span className="marker" aria-hidden="true">{st.done ? "✓" : i + 1}</span>
            <div className="grow">
              <h3>{st.title}{st.done && <span className="visually-hidden"> (done)</span>}</h3>
              <p className="muted">{st.body}</p>
            </div>
            {i === current && st.action}
          </li>
        ))}
      </ol>
      <p className="faint">Once there's data, this space becomes the report writer.</p>
    </section>
  );
}

export function RunTable({ runs }: { runs: Run[] }) {
  if (!runs.length) return <div className="empty">Nothing has run yet.</div>;
  return (
    <table>
      <thead>
        <tr><th>Run</th><th>Job</th><th>Status</th><th>Started</th><th className="num">Tokens</th><th>Details</th></tr>
      </thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.id} className="clickable" onClick={() => go(`runs/${r.id}`)}>
            <td>#{r.id}</td>
            <td>{r.job === "collect" ? "Collect" : "Report"}</td>
            <td><Status value={r.status} /></td>
            <td>{when(r.startedAt)}</td>
            <td className="num">{r.usage ? (r.usage.inputTokens + r.usage.outputTokens).toLocaleString() : "—"}</td>
            <td className="faint">
              {r.error ??
                (r.job === "report"
                  ? (r.params?.request ?? "").slice(0, 70)
                  : `${r.params?.query ? `Posts mentioning ${r.params.query}. ` : ""}${r.workers?.filter((w) => w === "done").length ?? 0} of ${r.workers?.length ?? 0} done`)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
