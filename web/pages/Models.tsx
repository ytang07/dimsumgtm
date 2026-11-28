import { useState } from "react";
import { api, type Model } from "../api";
import { PageHead, useFlash } from "../components/common";
import { useApi } from "../hooks";

const EMPTY = { name: "", provider: "anthropic" as Model["provider"], model: "claude-opus-5-5", endpoint: "", apiVersion: "2025-04-01-preview", inputPrice: "", outputPrice: "" };

export function Models() {
  const models = useApi<Model[]>("/api/models");
  const [form, setForm] = useState(EMPTY);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState<number | null>(null);
  const flash = useFlash();
  const set = (k: keyof typeof EMPTY, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const add = async () => {
    try {
      await api.post("/api/models", {
        name: form.name.trim() || (form.provider === "anthropic" ? "Claude" : "Azure OpenAI"),
        provider: form.provider,
        model: form.model.trim(),
        ...(form.provider === "azure-openai" && { endpoint: form.endpoint.trim(), apiVersion: form.apiVersion.trim() }),
        ...(form.inputPrice && { inputPricePerMTok: Number(form.inputPrice) }),
        ...(form.outputPrice && { outputPricePerMTok: Number(form.outputPrice) }),
      });
      setForm(EMPTY);
      setAdding(false);
      flash.ok("Model added. Press Test to check the connection.");
      await models.reload();
    } catch (e) {
      flash.fail((e as Error).message);
    }
  };

  const test = async (m: Model) => {
    setTesting(m.id);
    try {
      const r = await api.post<{ ok: boolean; latencyMs: number; error?: string }>(`/api/models/${m.id}/test`);
      r.ok ? flash.ok(`${m.name} answered in ${r.latencyMs} ms.`) : flash.fail(`${m.name}: ${r.error}`);
    } finally {
      setTesting(null);
    }
  };

  return (
    <>
      <PageHead title="Models" actions={!adding && <button className="primary" onClick={() => setAdding(true)}>Add model</button>}>
        Any model here can drive the browser agent, tag topics and write reports. API keys live in <code>.env.local</code> next to the app and never reach this page.
      </PageHead>
      {flash.node}
      {adding && (
        <section className="panel stack" style={{ marginBottom: 20 }}>
          <div className="row">
            <label className="field">
              Provider
              <select value={form.provider} onChange={(e) => { const p = e.target.value as Model["provider"]; setForm({ ...form, provider: p, model: p === "anthropic" ? "claude-opus-5-5" : "" }); }}>
                <option value="anthropic">Anthropic (Claude)</option>
                <option value="azure-openai">Azure OpenAI</option>
              </select>
            </label>
            <label className="field">Name<input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={form.provider === "anthropic" ? "Claude Opus" : "Azure GPT"} /></label>
            <label className="field">{form.provider === "anthropic" ? "Model ID" : "Deployment name"}<input value={form.model} onChange={(e) => set("model", e.target.value)} /></label>
          </div>
          {form.provider === "azure-openai" && (
            <div className="row">
              <label className="field grow">Endpoint<input value={form.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="https://your-resource.openai.azure.com/openai/v1" /></label>
              {!/\/openai\/v1\/?$/.test(form.endpoint.trim()) && <label className="field">API version<input value={form.apiVersion} onChange={(e) => set("apiVersion", e.target.value)} /></label>}
            </div>
          )}
          <div className="row">
            <label className="field">Input price per million tokens (optional)<input inputMode="decimal" value={form.inputPrice} onChange={(e) => set("inputPrice", e.target.value)} /></label>
            <label className="field">Output price per million tokens (optional)<input inputMode="decimal" value={form.outputPrice} onChange={(e) => set("outputPrice", e.target.value)} /></label>
          </div>
          <p className="faint">Needs {form.provider === "anthropic" ? "ANTHROPIC_API_KEY" : "AZURE_OPENAI_API_KEY"} in .env.local. Prices are only used to estimate cost per run.</p>
          <div className="row">
            <button className="primary" disabled={!form.model.trim() || (form.provider === "azure-openai" && !form.endpoint.trim())} onClick={add}>Add model</button>
            <button className="quiet" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </section>
      )}
      {models.data && !models.data.length && !adding && <div className="empty">No models yet. Add Claude or Azure OpenAI to start.</div>}
      {models.data && models.data.length > 0 && (
        <table>
          <thead><tr><th>Name</th><th>Provider</th><th>Model</th><th>Key</th><th /></tr></thead>
          <tbody>
            {models.data.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td>
                <td>{m.provider === "anthropic" ? "Anthropic" : "Azure OpenAI"}</td>
                <td>{m.model}{m.endpoint && <div className="faint">{m.endpoint}</div>}</td>
                <td>{m.hasKey ? "Found" : <span style={{ color: "var(--warn)" }}>Missing in .env.local</span>}</td>
                <td className="num">
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button disabled={testing === m.id} onClick={() => test(m)}>{testing === m.id ? "Testing…" : "Test"}</button>
                    <button className="quiet danger" onClick={async () => { if (confirm(`Remove ${m.name}?`)) { await api.del(`/api/models/${m.id}`); await models.reload(); } }}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
