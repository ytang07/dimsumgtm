import { useEffect, useState, type ReactNode } from "react";
import type { Model } from "../api";

export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

export function Status({ value, label }: { value: string; label?: string }) {
  const text = label ?? value.replace("_", " ");
  return (
    <span className="status">
      <span className={`dot ${value}`} aria-hidden="true" />
      {text.charAt(0).toUpperCase() + text.slice(1)}
    </span>
  );
}

const MODEL_KEY = "agent-hub:model";

export function ModelSelect({ models, value, onChange }: { models: Model[]; value: number | null; onChange: (id: number) => void }) {
  useEffect(() => {
    if (value != null || !models.length) return;
    let saved: number | null = null;
    try {
      saved = Number(localStorage.getItem(MODEL_KEY)) || null;
    } catch {}
    onChange(models.find((m) => m.id === saved)?.id ?? models[0].id);
  }, [models, value]);
  return (
    <label className="field">
      Model
      <select
        value={value ?? ""}
        onChange={(e) => {
          const id = Number(e.target.value);
          try {
            localStorage.setItem(MODEL_KEY, String(id));
          } catch {}
          onChange(id);
        }}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.hasKey ? "" : " (no key)"}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? <div className="notice fail" role="alert">{error}</div> : null;
}

export function useFlash() {
  const [msg, setMsg] = useState<{ text: string; kind: "ok" | "fail" } | null>(null);
  const node = msg ? (
    <div className={`notice ${msg.kind === "fail" ? "fail" : ""}`} role="status">
      {msg.text}
    </div>
  ) : null;
  return { node, ok: (text: string) => setMsg({ text, kind: "ok" }), fail: (text: string) => setMsg({ text, kind: "fail" }), clear: () => setMsg(null) };
}
