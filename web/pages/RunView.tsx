import { useEffect, useMemo, useState } from "react";
import { api, when, type Run, type Step } from "../api";
import { PageHead, Status } from "../components/common";
import { useApi } from "../hooks";

interface LiveWorker {
  id: number;
  label: string;
  status: string;
  error?: string | null;
  steps: Step[];
}

const KIND_LABEL: Record<Step["kind"], string> = {
  model: "Model",
  tool_call: "Action",
  tool_result: "Result",
  refusal: "Blocked",
  log: "Note",
};

function describe(s: Step): string {
  const p = s.payload;
  if (s.kind === "model") return p?.text ?? "";
  if (s.kind === "tool_call") return `${p?.name}(${p?.args && Object.keys(p.args).length ? JSON.stringify(p.args).slice(0, 140) : ""})`;
  if (s.kind === "tool_result") return `${p?.name}: ${p?.isError ? "error. " : ""}${typeof p?.text === "string" ? p.text.split("\n")[0].slice(0, 160) : p?.rows != null ? `${p.rows} rows` : ""}`;
  if (s.kind === "refusal") return `${p?.name} blocked: ${p?.reason}`;
  if (typeof p === "string") return p;
  if (p?.reportId) return `Report saved${p.warnings?.length ? ` with ${p.warnings.length} numbers to check` : ""}.`;
  return JSON.stringify(p);
}

const isError = (s: Step) => s.kind === "tool_result" && s.payload?.isError;

export function RunView({ id }: { id: number }) {
  const meta = useApi<Run & { reportId: number | null }>(`/api/runs/${id}`, [id]);
  const [workers, setWorkers] = useState<Map<number, LiveWorker>>(new Map());
  const [runStatus, setRunStatus] = useState<string | null>(null);
  const [selectedWorker, setSelectedWorker] = useState<number | null>(null);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);

  useEffect(() => {
    setWorkers(new Map());
    const es = new EventSource(`/api/runs/${id}/events`);
    const update = (fn: (m: Map<number, LiveWorker>) => void) =>
      setWorkers((prev) => {
        const next = new Map(prev);
        fn(next);
        return next;
      });
    es.addEventListener("worker", (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      update((m) => m.set(d.workerId, { ...(m.get(d.workerId) ?? { steps: [] }), id: d.workerId, label: d.label, status: d.status, error: d.error }));
      setSelectedWorker((cur) => cur ?? d.workerId);
    });
    es.addEventListener("step", (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      update((m) => {
        const w = m.get(d.workerId);
        if (w) m.set(d.workerId, { ...w, steps: [...w.steps, d.step] });
      });
    });
    es.addEventListener("run", (e) => {
      setRunStatus(JSON.parse((e as MessageEvent).data).status);
      void meta.reload();
    });
    es.addEventListener("end", () => es.close());
    return () => es.close();
  }, [id]);

  const list = [...workers.values()];
  const current = selectedWorker != null ? workers.get(selectedWorker) : undefined;
  const steps = current?.steps ?? [];
  const step = steps.find((s) => s.id === selectedStep) ?? null;
  const shot = useMemo(() => {
    const pool = step ? steps.filter((s) => s.n <= step.n) : steps;
    return [...pool].reverse().find((s) => s.screenshotUrl)?.screenshotUrl ?? null;
  }, [steps, step]);

  const run = meta.data;
  const status = runStatus ?? run?.status ?? "running";
  const live = status === "running";
  const title = run ? `${run.job === "collect" ? "Collection" : "Report run"} #${id}` : `Run #${id}`;

  return (
    <>
      <PageHead
        title={title}
        actions={
          <>
            <Status value={status} />
            {live && <button className="danger" onClick={() => api.post(`/api/runs/${id}/stop`)}>Stop</button>}
            {run?.reportId && <a className="button primary" href={`#/reports/${run.reportId}`}>Open report</a>}
          </>
        }
      >
        {run && (
          <>
            Started {when(run.startedAt)}
            {run.usage && `, ${(run.usage.inputTokens + run.usage.outputTokens).toLocaleString()} tokens`}
            {run.usage?.cost != null && `, about $${run.usage.cost.toFixed(2)}`}
            {run.job === "report" && run.params?.request && <><br />“{run.params.request}”</>}
          </>
        )}
      </PageHead>
      {run?.error && <div className="notice fail" style={{ marginBottom: 16 }}>{run.error}</div>}

      <div className="lanes" role="list">
        {list.map((w) => (
          <div key={w.id} className="lane" role="listitem" aria-selected={w.id === selectedWorker} onClick={() => setSelectedWorker(w.id)}>
            <div className="lane-head">
              <strong>{w.label}</strong>
              <Status value={w.status} />
              {w.error && w.status !== "signed_out" && <span className="faint">{w.error}</span>}
            </div>
            <div className="trace" aria-label={`${w.steps.length} steps`}>
              {w.steps.map((s) => (
                <button
                  key={s.id}
                  className={`tick ${isError(s) ? "error" : s.kind}`}
                  title={`${s.n}. ${KIND_LABEL[s.kind]}: ${describe(s).slice(0, 120)}`}
                  aria-label={`Step ${s.n}, ${KIND_LABEL[s.kind]}`}
                  aria-pressed={s.id === selectedStep}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedWorker(w.id);
                    setSelectedStep(s.id);
                  }}
                />
              ))}
            </div>
          </div>
        ))}
        {!list.length && <div className="empty">{live ? "Starting…" : "This run has no steps."}</div>}
      </div>

      {current && (
        <div className="run-detail">
          <div className="panel steplog">
            <h3 style={{ marginBottom: 8 }}>{current.label}</h3>
            <ul>
              {steps.map((s) => (
                <li key={s.id} aria-current={s.id === selectedStep} onClick={() => setSelectedStep(s.id)}>
                  <span className="k">{s.n}</span>
                  <div>
                    <span className={s.kind === "refusal" ? "refusal" : ""}>
                      <strong>{KIND_LABEL[s.kind]}</strong> {describe(s)}
                    </span>
                    {s.id === selectedStep && s.payload?.text && s.kind === "tool_result" && <pre>{s.payload.text}</pre>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="stack">
            {shot ? <img className="shot" src={shot} alt={`What the agent saw for ${current.label}`} /> : <div className="empty">Screenshots appear here as the agent moves between pages.</div>}
          </div>
        </div>
      )}
    </>
  );
}
