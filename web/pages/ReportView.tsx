import { useMemo, useState } from "react";
import { renderMarkdown } from "../../server/report/markdown";
import { api, when, type Report } from "../api";
import { PageHead, useFlash } from "../components/common";
import { go, useApi } from "../hooks";

export function ReportView({ id }: { id: number }) {
  const report = useApi<Report>(`/api/reports/${id}`, [id]);
  const html = useMemo(() => (report.data ? renderMarkdown(report.data.markdown) : ""), [report.data]);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const flash = useFlash();
  const r = report.data;
  if (report.error) return <div className="notice fail">{report.error}</div>;
  if (!r) return null;

  const save = async () => {
    try {
      await api.post("/api/saved-requests", { name: name.trim(), request: r.request, audience: r.audience });
      flash.ok(`Saved as "${name.trim()}". Pick it from Saved requests on the dashboard.`);
      setSaving(false);
    } catch (e) {
      flash.fail((e as Error).message);
    }
  };

  return (
    <>
      <PageHead
        title={`Report #${r.id}`}
        actions={
          <>
            <a className="button" href={`/api/reports/${r.id}/md`}>Download Markdown</a>
            <a className="button" href={`/api/reports/${r.id}/pdf`}>Download PDF</a>
            <button onClick={() => setSaving((s) => !s)}>Save this request</button>
            <button
              className="quiet danger"
              onClick={async () => {
                if (!confirm("Delete this report? This can't be undone.")) return;
                await api.del(`/api/reports/${r.id}`);
                go("reports");
              }}
            >
              Delete
            </button>
          </>
        }
      >
        {r.audience === "me" ? "For me" : "For a partner"}, written {when(r.createdAt)}. <a href={`#/runs/${r.runId}`}>See how it was made</a>
      </PageHead>
      {flash.node}
      {saving && (
        <div className="panel row" style={{ marginBottom: 16 }}>
          <label className="field grow">
            Name
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Monthly sponsor report" />
          </label>
          <button className="primary" disabled={!name.trim()} onClick={save}>Save request</button>
        </div>
      )}
      <div className="panel">
        <p className="faint" style={{ marginBottom: 16 }}>Request: {r.request}</p>
        <article className="report" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </>
  );
}
