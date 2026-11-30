import { useState } from "react";
import { api, type Rule } from "../../api";

// "Saved to style guide" lines after a comment, each with an Undo.
export function SavedRules({ rules, onUndone }: { rules: Rule[]; onUndone: (id: number) => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!rules.length) return null;
  const undo = async (r: Rule) => {
    setError(null);
    setBusy(r.id);
    try {
      await api.post(`/api/studio/style/rules/${r.id}/undo`);
      onUndone(r.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <ul className="saved-rules" aria-live="polite">
      {rules.map((r) => (
        <li key={r.id}>
          <span>Saved to style guide: “{r.text}”</span>
          <button type="button" className="quiet" disabled={busy !== null} onClick={() => void undo(r)}>{busy === r.id ? "Undoing…" : "Undo"}</button>
        </li>
      ))}
      {error && <li className="problem" role="alert">{error}</li>}
    </ul>
  );
}
