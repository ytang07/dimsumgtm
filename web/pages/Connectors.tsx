import { useState } from "react";
import { api, when, type ConnectorInfo } from "../api";
import { PageHead, Status, useFlash } from "../components/common";
import { useApi } from "../hooks";

const MODE_LABEL: Record<string, string> = { browser: "Browser", desktop: "Desktop control (coming later)", api: "Official API" };
const KIND_LABEL = { personal: "Personal", company_page: "Company page", creator: "Creator" } as const;

export function Connectors() {
  const list = useApi<ConnectorInfo[]>("/api/connectors");
  const [busy, setBusy] = useState<string | null>(null);
  const flash = useFlash();

  const act = async (id: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(id);
    try {
      await fn();
      if (done) flash.ok(done);
      await list.reload();
    } catch (e) {
      flash.fail((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead title="Connectors">
        The agent uses its own Chrome window. Sign in to each site there once. Agent Hub never sees or stores your passwords.
      </PageHead>
      {flash.node}
      <div className="stack" style={{ marginTop: 12 }}>
        {(list.data ?? []).map((c) => (
          <section key={c.id} className="panel stack" style={{ gap: 12 }}>
            <div className="row">
              <h2 className="grow">{c.name}</h2>
              <Status value={c.status} label={c.status === "unknown" ? "Not checked" : undefined} />
              <span className="faint">checked {when(c.checkedAt)}</span>
            </div>
            <div className="row">
              <button
                disabled={busy === c.id}
                onClick={() => act(c.id, () => api.post(`/api/connectors/${c.id}/sign-in`), `Sign in to ${c.name} in the Agent Hub Chrome window, then press Check.`)}
              >
                Sign in
              </button>
              <button className={c.status !== "signed_in" ? "primary" : ""} disabled={busy === c.id} onClick={() => act(c.id, () => api.post(`/api/connectors/${c.id}/check`))}>
                {busy === c.id ? "Checking…" : "Check"}
              </button>
              <div className="grow" />
              <label className="field">
                Mode
                <select value={c.mode} onChange={(e) => act(c.id, () => api.patch(`/api/connectors/${c.id}`, { mode: e.target.value }))}>
                  {c.modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m] ?? m}</option>)}
                </select>
              </label>
              <label className="check">
                <input type="checkbox" checked={c.enabled} onChange={(e) => act(c.id, () => api.patch(`/api/connectors/${c.id}`, { enabled: e.target.checked }))} />
                Include in collections
              </label>
            </div>
            {c.accounts.length > 0 ? (
              <table>
                <tbody>
                  {c.accounts.map((a) => (
                    <tr key={a.id}>
                      <td>{a.handle}</td>
                      <td className="faint">{KIND_LABEL[a.kind]}</td>
                      <td className="num">
                        <label className="check">
                          <input type="checkbox" checked={a.included} onChange={(e) => act(c.id, () => api.patch(`/api/accounts/${a.id}`, { included: e.target.checked }))} />
                          Collect
                        </label>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="faint">Accounts appear here after a successful check.{c.id === "linkedin" ? " Company pages you manage are listed too." : ""}</p>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
