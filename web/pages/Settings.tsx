import { useEffect, useState } from "react";
import { api, type Settings as S } from "../api";
import { PageHead, useFlash } from "../components/common";
import { useApi } from "../hooks";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function Settings() {
  const settings = useApi<S>("/api/settings");
  const [s, setS] = useState<S | null>(null);
  const flash = useFlash();
  useEffect(() => setS(settings.data), [settings.data]);
  if (!s) return null;

  const save = async () => {
    try {
      setS(await api.put<S>("/api/settings", s));
      flash.ok("Settings saved.");
    } catch (e) {
      flash.fail((e as Error).message);
    }
  };

  return (
    <>
      <PageHead title="Settings" />
      {flash.node}
      <section className="panel stack">
        <h2>Collecting</h2>
        <div className="row">
          <label className="field">
            First collection goes back (days)
            <input type="number" min={7} max={365} value={s.backfillDays} onChange={(e) => setS({ ...s, backfillDays: Number(e.target.value) })} />
          </label>
          <label className="field">
            Refresh numbers for posts from the last (days)
            <input type="number" min={1} max={365} value={s.refreshDays} onChange={(e) => setS({ ...s, refreshDays: Number(e.target.value) })} />
          </label>
        </div>
        <p className="faint">Going further back takes longer and is paced more slowly, so it looks less like a bot.</p>
        <h2 style={{ marginTop: 12 }}>Weekly collection</h2>
        <label className="check">
          <input type="checkbox" checked={s.weeklyCollect.enabled} onChange={(e) => setS({ ...s, weeklyCollect: { ...s.weeklyCollect, enabled: e.target.checked } })} />
          Collect automatically once a week
        </label>
        <div className="row">
          <label className="field">
            Day
            <select value={s.weeklyCollect.weekday} onChange={(e) => setS({ ...s, weeklyCollect: { ...s.weeklyCollect, weekday: Number(e.target.value) } })}>
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
          <label className="field">
            Hour
            <select value={s.weeklyCollect.hour} onChange={(e) => setS({ ...s, weeklyCollect: { ...s.weeklyCollect, hour: Number(e.target.value) } })}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
            </select>
          </label>
        </div>
        <p className="faint">This runs only while Agent Hub is open, using the first model on the Models page.</p>
        <div><button className="primary" onClick={save}>Save settings</button></div>
      </section>
    </>
  );
}
