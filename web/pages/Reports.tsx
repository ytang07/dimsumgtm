import { when, type Report } from "../api";
import { PageHead } from "../components/common";
import { go, useApi } from "../hooks";

export function Reports() {
  const reports = useApi<Report[]>("/api/reports");
  return (
    <>
      <PageHead title="Reports">Every report keeps the request it answered and the queries behind its numbers.</PageHead>
      {reports.data && !reports.data.length && <div className="empty">No reports yet. Write one from the <a href="#/dashboard">dashboard</a>.</div>}
      {reports.data && reports.data.length > 0 && (
        <table>
          <thead><tr><th>Request</th><th>Audience</th><th>Written</th><th>Checks</th></tr></thead>
          <tbody>
            {reports.data.map((r) => (
              <tr key={r.id} className="clickable" onClick={() => go(`reports/${r.id}`)}>
                <td>{r.request.slice(0, 110)}</td>
                <td>{r.audience === "me" ? "For me" : "For a partner"}</td>
                <td>{when(r.createdAt)}</td>
                <td>{r.warnings?.length ? <span className="tag" style={{ color: "var(--warn)" }}>{r.warnings.length} to check</span> : <span className="faint">All numbers traced</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
