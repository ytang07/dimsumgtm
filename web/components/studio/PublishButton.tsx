import { useState } from "react";
import { api, type Draft } from "../../api";
import { go } from "../../hooks";

// Makes an unapproved draft of these files and opens it, where accounts, times and the caption are picked and approved.
export function PublishButton({ projectId, outputIds, label = "Publish…", disabled }: { projectId: number; outputIds: number[]; label?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await api.post<Draft>(`/api/studio/projects/${projectId}/draft`, { outputIds });
      go(`publish/${d.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="quiet" disabled={disabled || busy || !outputIds.length} onClick={() => void publish()}>
        {busy ? "Making draft…" : label}
      </button>
      {error && <span className="problem" role="alert">{error}</span>}
    </>
  );
}
