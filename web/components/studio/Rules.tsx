import { useState } from "react";
import { api, type Rule } from "../../api";
import { ErrorNote } from "../common";

const origin = (r: Rule) => (r.projectId != null ? `from project ${r.projectId}${r.checkin != null ? `, check-in ${r.checkin}` : ""}` : "added by you");

export function Rules({ rules, reload }: { rules: Rule[]; reload: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel stack">
      <h2>Rules</h2>
      <p className="muted">Standing preferences the writer follows on every project. Corrections you make during a project's check-ins can land here too.</p>
      <ErrorNote error={error} />
      {rules.length === 0 ? (
        <p className="empty">No rules yet.</p>
      ) : (
        <ul className="account-picks">
          {rules.map((r) => (
            <li key={r.id}>
              {editing?.id === r.id ? (
                <form
                  className="row grow"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      await api.patch(`/api/studio/style/rules/${r.id}`, { text: editing.text });
                      setEditing(null);
                    });
                  }}
                >
                  <input className="grow" aria-label="Rule text" value={editing.text} onChange={(e) => setEditing({ id: r.id, text: e.target.value })} autoFocus />
                  <button type="submit" className="primary" disabled={busy || !editing.text.trim()}>Save</button>
                  <button type="button" className="quiet" onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : (
                <>
                  <div className="grow stack">
                    <span>{r.text}</span>
                    <span className="faint">{origin(r)}</span>
                  </div>
                  <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ id: r.id, text: r.text })}>Edit</button>
                  <button type="button" className="quiet danger" disabled={busy} onClick={() => void act(() => api.del(`/api/studio/style/rules/${r.id}`))}>Delete</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await api.post("/api/studio/style/rules", { text });
            setText("");
          });
        }}
      >
        <label className="field grow">
          Add rule
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Never use the word “delve”" />
        </label>
        <button type="submit" disabled={busy || !text.trim()}>Add rule</button>
      </form>
    </section>
  );
}
