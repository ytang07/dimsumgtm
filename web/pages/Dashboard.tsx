import { useEffect, useState } from "react";
import { api, PLATFORM_NAMES, when, type ConnectorInfo, type Model, type Overview, type Run, type SavedRequest } from "../api";
import { ErrorNote, ModelSelect, PageHead, Status } from "../components/common";
import { go, useApi } from "../hooks";

export function Dashboard() {
  const overview = useApi<Overview>("/api/overview");
  const connectors = useApi<ConnectorInfo[]>("/api/connectors");
  const models = useApi<Model[]>("/api/models");
  const runs = useApi<Run[]>("/api/runs");
  const saved = useApi<SavedRequest[]>("/api/saved-requests");
  const [modelId, setModelId] = useState<number | null>(null);
  const [request, setRequest] = useState("");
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

  const collect = async () => {
    if (!modelId) return;
    setBusy(true);
    setError(null);
    try {
      const { runId } = await api.post<{ runId: number }>("/api/collect", { modelId });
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
  return (
    <>
      <PageHead title="Dashboard">Collect numbers from your accounts, then ask for the report you need.</PageHead>
      <ErrorNote error={error} />
      {noModels && (
        <div className="notice warn" style={{ marginBottom: 20 }}>
          Add a model before running anything. <a href="#/models">Add a model</a>
        </div>
      )}

      <section className="panel composer stack">
        <label htmlFor="req" className="faint">What should the report cover?</label>
        <textarea
          id="req"
          value={request}
          onChange={(e) => setRequest(e.target.value)}
          placeholder="Top LinkedIn posts about AI agents over the last 90 days, by topic"
        />
        <div className="row">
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
          <button className="primary" disabled={!modelId || busy || !o?.posts} onClick={writeReport}>
            Write report
          </button>
        </div>
        {o && !o.posts && <p className="faint">Reports need collected data. Run a collection first.</p>}
        {!request && o?.posts ? <p className="faint">Leave it empty for the standard report: top posts overall and by topic for the last 28 days, followers, and a platform comparison.</p> : null}
      </section>

      <section className="section">
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 className="grow">Accounts</h2>
          <span className="faint">Last collected {when(o?.lastCollectedAt)}</span>
          {o?.runningCollect ? (
            <a className="button" href={`#/runs/${o.runningCollect}`}>Watch collection</a>
          ) : (
            <button disabled={!modelId || busy || !accounts.length} onClick={collect}>Collect now</button>
          )}
        </div>
        {accounts.length ? (
          <div className="accounts-strip">
            {accounts.map((a) => (
              <div key={a.id}>
                <span className="platform">{PLATFORM_NAMES[a.platform] ?? a.platform}</span>
                <span className="muted">{a.handle}{a.kind === "company_page" ? " (page)" : ""}</span>
                <Status value={a.included ? a.connector.status : "stopped"} label={a.included ? undefined : "excluded"} />
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            No accounts yet. Sign in to your sites in the agent's browser. <a href="#/connectors">Open connectors</a>
          </div>
        )}
        {o && (
          <div className="figures" style={{ marginTop: 16 }}>
            <div><b>{o.posts}</b><span className="faint">posts stored</span></div>
            <div><b>{o.reports}</b><span className="faint">reports</span></div>
            <div><b>{o.untagged}</b><span className="faint">posts without a topic</span></div>
            {o.suggestedTopics > 0 && <div><b>{o.suggestedTopics}</b><a className="faint" href="#/topics">topics to review</a></div>}
          </div>
        )}
      </section>

      <section className="section">
        <h2>Recent runs</h2>
        <RunTable runs={(runs.data ?? []).slice(0, 6)} />
      </section>
    </>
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
                  : `${r.workers?.filter((w) => w === "done").length ?? 0} of ${r.workers?.length ?? 0} done`)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
