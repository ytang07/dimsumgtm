import { useState } from "react";
import { api, type Motion, type PresetId, type StyleSnapshot } from "../../api";
import { ErrorNote, useFlash } from "../common";

const SPEEDS: [Motion["speed"], string][] = [["slow", "Slow"], ["normal", "Normal"], ["fast", "Fast"]];
const ENTRANCES: [Motion["entrance"], string][] = [["rise", "Rise and fade in"], ["fade", "Fade in"], ["none", "No entrance"]];
const TRANSITIONS: [Motion["transition"], string][] = [["fade", "Fade"], ["slide", "Slide"], ["none", "Cut"]];

const PRESETS: [PresetId, string][] = [["carousel-4x5", "Carousel (4:5)"], ["square", "Square"], ["landscape", "Landscape"]];

export function StyleSettings({ style, reload }: { style: StyleSnapshot; reload: () => Promise<void> }) {
  const [words, setWords] = useState(String(style.settings.maxWordsPerSlide));
  const [min, setMin] = useState(String(style.settings.slideCount.min));
  const [max, setMax] = useState(String(style.settings.slideCount.max));
  const [presets, setPresets] = useState<PresetId[]>(style.settings.defaultPresets);
  const [motion, setMotion] = useState<Motion>(style.settings.motion);
  const setM = (p: Partial<Motion>) => setMotion((m) => ({ ...m, ...p }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flash = useFlash();

  const save = async () => {
    setError(null);
    flash.clear();
    const [w, lo, hi] = [Number(words), Number(min), Number(max)];
    if (![w, lo, hi].every(Number.isInteger)) return setError("Use whole numbers.");
    if (lo > hi) return setError("The fewest slides can't be more than the most.");
    if (!presets.length) return setError("Pick at least one size.");
    setBusy(true);
    try {
      await api.put("/api/studio/style", { settings: { maxWordsPerSlide: w, slideCount: { min: lo, max: hi }, defaultPresets: presets, motion } });
      flash.ok("Settings saved.");
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel stack">
      <h2>Settings</h2>
      <ErrorNote error={error} />
      {flash.node}
      <div className="row">
        <label className="field">
          Words per slide, at most
          <input type="number" min={5} max={200} value={words} onChange={(e) => setWords(e.target.value)} />
        </label>
        <label className="field">
          Fewest slides
          <input type="number" min={1} max={30} value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label className="field">
          Most slides
          <input type="number" min={1} max={30} value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
      </div>
      <fieldset className="editor">
        <legend className="faint">Default sizes for a new project</legend>
        <div className="row">
          {PRESETS.map(([id, label]) => (
            <label key={id} className="check">
              <input type="checkbox" checked={presets.includes(id)} onChange={(e) => setPresets((p) => (e.target.checked ? [...p, id] : p.filter((x) => x !== id)))} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="editor">
        <legend className="faint">Animation (MP4 and GIF)</legend>
        <div className="row">
          <label className="field">
            Speed
            <select value={motion.speed} onChange={(e) => setM({ speed: e.target.value as Motion["speed"] })}>
              {SPEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            Text enters with
            <select value={motion.entrance} onChange={(e) => setM({ entrance: e.target.value as Motion["entrance"] })}>
              {ENTRANCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            Between slides
            <select value={motion.transition} onChange={(e) => setM({ transition: e.target.value as Motion["transition"] })}>
              {TRANSITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={motion.emphasis} onChange={(e) => setM({ emphasis: e.target.checked })} />
          Key numbers pop in (zoom)
        </label>
      </fieldset>
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>Save settings</button>
      </div>
    </section>
  );
}
