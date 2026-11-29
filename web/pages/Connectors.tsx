import { useState } from "react";
import { api, when, type Account, type ConnectorInfo, type LoginInfo } from "../api";
import { PageHead, Status, useFlash } from "../components/common";
import { useApi } from "../hooks";

const MODE_LABEL: Record<string, string> = { browser: "Browser", desktop: "Desktop control (coming later)", api: "Official API" };
const KIND_LABEL = { personal: "Personal", company_page: "Company page", creator: "Creator" } as const;

export function Connectors() {
  const list = useApi<ConnectorInfo[]>("/api/connectors");
  const [busy, setBusy] = useState<string | null>(null);
  const flash = useFlash();

  const act = async (key: string, fn: () => Promise<unknown>, done?: string | ((r: any) => string | undefined)) => {
    setBusy(key);
    try {
      const r = await fn();
      const msg = typeof done === "function" ? done(r) : done;
      if (msg) flash.ok(msg);
      await list.reload();
    } catch (e) {
      flash.fail((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const accountsTable = (c: ConnectorInfo, accounts: Account[]) => (
    <table>
      <tbody>
        {accounts.map((a) => (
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
  );

  const loginBlock = (c: ConnectorInfo, l: LoginInfo) => {
    const key = `login-${l.id}`;
    const accounts = c.accounts.filter((a) => a.loginId === l.id);
    return (
      <div key={l.id} className="login stack">
        <div className="row">
          <strong className="grow">{l.label}</strong>
          <Status value={l.status} label={l.status === "unknown" ? "Not checked" : undefined} />
          <span className="faint">checked {when(l.checkedAt)}</span>
        </div>
        <div className="row">
          <button disabled={busy === key} onClick={() => act(key, () => api.post(`/api/logins/${l.id}/sign-in`), `Sign in in the Chrome window labelled ${c.name} ${l.label.toLowerCase()}, then press Check.`)}>
            Sign in
          </button>
          <button
            className={l.status !== "signed_in" ? "primary" : ""}
            disabled={busy === key}
            onClick={() => act(key, () => api.post(`/api/logins/${l.id}/check`), (r) => (r?.skipped?.length ? `Already connected on another login, so left there: ${r.skipped.join(", ")}.` : undefined))}
          >
            {busy === key ? "Checking…" : "Check"}
          </button>
          <div className="grow" />
          <button
            className="quiet"
            disabled={busy === key}
            onClick={() =>
              confirm(`Remove ${c.name} ${l.label}? Its Chrome profile is deleted and you'd sign in again to use it. Analytics history stays.`) &&
              act(key, () => api.del(`/api/logins/${l.id}`), `Removed ${c.name} ${l.label}.`)
            }
          >
            Remove
          </button>
        </div>
        {accounts.length > 0 ? accountsTable(c, accounts) : <p className="faint">Accounts appear here after a successful check.{c.id === "linkedin" ? " Company pages you manage are listed too." : ""}</p>}
      </div>
    );
  };

  return (
    <>
      <PageHead title="Connectors">
        Each account signs in once in its own Chrome window. Agent Hub never sees or stores your passwords.
      </PageHead>
      {flash.node}
      <div className="stack" style={{ marginTop: 12 }}>
        {(list.data ?? []).map((c) => {
          const orphans = c.accounts.filter((a) => a.loginId === null);
          const next = Math.max(0, ...c.logins.map((l) => Number(/\d+$/.exec(l.label)?.[0] ?? 0))) + 1;
          return (
            <section key={c.id} className="panel stack" style={{ gap: 12 }}>
              <div className="row">
                <h2 className="grow">{c.name}</h2>
                <Status value={c.status} label={c.status === "unknown" ? "Not checked" : undefined} />
              </div>
              <div className="row">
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
              {c.logins.length ? (
                c.logins.map((l) => loginBlock(c, l))
              ) : (
                <div className="row">
                  <button className="primary" disabled={busy === c.id} onClick={() => act(c.id, () => api.post(`/api/connectors/${c.id}/sign-in`), `Sign in to ${c.name} in the Agent Hub Chrome window, then press Check.`)}>
                    Sign in
                  </button>
                  <button disabled={busy === c.id} onClick={() => act(c.id, () => api.post(`/api/connectors/${c.id}/check`))}>
                    {busy === c.id ? "Checking…" : "Check"}
                  </button>
                </div>
              )}
              {orphans.length > 0 && (
                <div className="login stack">
                  <strong>No login</strong>
                  <p className="faint">Sign in again to collect or post.</p>
                  {accountsTable(c, orphans)}
                </div>
              )}
              {c.kind === "site" && c.logins.length > 0 && (
                <div className="row">
                  <button
                    disabled={busy === `add-${c.id}`}
                    onClick={() => act(`add-${c.id}`, () => api.post(`/api/connectors/${c.id}/logins`), `Sign in in the new Chrome window labelled ${c.name} login ${next}, then press Check.`)}
                  >
                    Add another account
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
