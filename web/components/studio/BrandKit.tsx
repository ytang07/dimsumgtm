import { useState } from "react";
import { api, ApiError, BUILTIN_FONTS, COLOR_ROLES, uploadFile, type AssetMeta, type BrandKit as Kit, type ColorRole, type FontChoice, type StyleSnapshot } from "../../api";
import { ErrorNote, useFlash } from "../common";

const ROLE_LABELS: Record<ColorRole, string> = { primary: "Primary", accent: "Accent", surface: "Background", text: "Text", muted: "Muted" };
const HEX = /^#[0-9a-f]{6}$/i;
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const fontValue = (f: FontChoice) => ("builtin" in f ? `b:${f.builtin}` : `a:${f.assetId}`);
const fontFrom = (v: string): FontChoice => (v.startsWith("b:") ? { builtin: v.slice(2) as (typeof BUILTIN_FONTS)[number] } : { assetId: Number(v.slice(2)) });

function AssetUpload({ label, role, asset, onDone, onError }: { label: string; role: "logo" | "headshot"; asset?: AssetMeta; onDone: () => Promise<void>; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      await uploadFile(`/api/studio/style/assets?role=${role}`, f);
      await onDone();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack kit-asset">
      <strong>{label}</strong>
      {asset ? <img className="kit-preview" src={`/api/studio/assets/${asset.id}`} alt={`${label} preview`} /> : <div className="kit-preview empty">None yet</div>}
      <label className="button">
        {busy ? "Uploading…" : asset ? "Replace" : "Upload"}
        <input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
    </div>
  );
}

export function BrandKit({ style, reload }: { style: StyleSnapshot; reload: () => Promise<void> }) {
  const [colors, setColors] = useState<Record<ColorRole, string>>(style.kit.colors);
  const [fonts, setFonts] = useState(style.kit.fonts);
  const [handles, setHandles] = useState(style.kit.handles.join(", "));
  const [domains, setDomains] = useState(style.kit.ownDomains.join(", "));
  const [placement, setPlacement] = useState(style.kit.placement);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const flash = useFlash();

  const run = async (label: string, fn: () => Promise<void>) => {
    setError(null);
    flash.clear();
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sample = () =>
    run("Sampling…", async () => {
      try {
        const r = await api.post<StyleSnapshot & { found: ColorRole[] }>("/api/studio/style/sample-colors");
        setColors(r.kit.colors);
        const missing = COLOR_ROLES.filter((c) => !r.found.includes(c));
        flash.ok(`Sampled ${r.found.map((c) => ROLE_LABELS[c]).join(", ")} from the logo.${missing.length ? ` Not found: ${missing.map((c) => ROLE_LABELS[c]).join(", ")}. Those keep their current color.` : ""}`);
        await reload();
      } catch (e) {
        if (e instanceof ApiError && Array.isArray(e.body?.found)) {
          const missing = COLOR_ROLES.filter((c) => !e.body.found.includes(c));
          throw new Error(`${e.message} Not found: ${missing.map((c) => ROLE_LABELS[c]).join(", ")}.`);
        }
        throw e;
      }
    });

  const save = () =>
    run("Saving…", async () => {
      const bad = COLOR_ROLES.filter((c) => !HEX.test(colors[c]));
      if (bad.length) throw new Error(`Use a hex color like #1f4fd8 for ${bad.map((c) => ROLE_LABELS[c]).join(", ")}.`);
      await api.put("/api/studio/style", { kit: { colors, fonts, handles: list(handles), ownDomains: list(domains), placement } });
      flash.ok("Brand kit saved.");
      await reload();
    });

  const uploadFont = (f: File | undefined) =>
    f &&
    run("Uploading font…", async () => {
      await uploadFile("/api/studio/style/assets?role=font", f);
      await reload();
    });

  const fontSelect = (which: "heading" | "body", label: string) => (
    <label className="field">
      {label}
      <select value={fontValue(fonts[which])} onChange={(e) => setFonts((f) => ({ ...f, [which]: fontFrom(e.target.value) }))}>
        <optgroup label="Built in">
          {BUILTIN_FONTS.map((n) => (
            <option key={n} value={`b:${n}`}>{n}</option>
          ))}
        </optgroup>
        {style.assets.fonts.length > 0 && (
          <optgroup label="Uploaded">
            {style.assets.fonts.map((a) => (
              <option key={a.id} value={`a:${a.id}`}>{a.name ?? `Font ${a.id}`}</option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
  const place = <K extends keyof Kit["placement"]>(key: K, label: string, options: [Kit["placement"][K], string][]) => (
    <label className="field">
      {label}
      <select value={placement[key]} onChange={(e) => setPlacement((p) => ({ ...p, [key]: e.target.value as Kit["placement"][K] }))}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="panel stack">
      <h2>Brand kit</h2>
      <ErrorNote error={error} />
      {flash.node}

      <div className="row kit-assets">
        <AssetUpload label="Logo" role="logo" asset={style.assets.logo} onDone={reload} onError={setError} />
        <AssetUpload label="Headshot" role="headshot" asset={style.assets.headshot} onDone={reload} onError={setError} />
      </div>

      <div className="stack">
        <div className="row">
          <h3 className="grow">Colors</h3>
          <button type="button" disabled={!!busy || !style.assets.logo} onClick={() => void sample()}>Sample colors from logo</button>
        </div>
        {!style.kit.colorsSampled && <p className="notice warn">These are placeholder colors. Upload your logo and sample its blue, yellow and white.</p>}
        <div className="swatches">
          {COLOR_ROLES.map((role) => (
            <div key={role} className="swatch">
              <input
                type="color"
                aria-label={`${ROLE_LABELS[role]} color picker`}
                value={HEX.test(colors[role]) ? colors[role].toLowerCase() : "#000000"}
                onChange={(e) => setColors((c) => ({ ...c, [role]: e.target.value }))}
              />
              <label className="field">
                {ROLE_LABELS[role]}
                <input
                  value={colors[role]}
                  maxLength={7}
                  spellCheck={false}
                  aria-invalid={!HEX.test(colors[role])}
                  onChange={(e) => setColors((c) => ({ ...c, [role]: e.target.value }))}
                />
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="stack">
        <h3>Fonts</h3>
        <div className="row">
          {fontSelect("heading", "Heading font")}
          {fontSelect("body", "Body font")}
          <label className="button">
            Upload a font
            <input className="visually-hidden" type="file" accept=".ttf,.otf,.woff2,font/ttf,font/otf,font/woff2" onChange={(e) => void uploadFont(e.target.files?.[0])} />
          </label>
        </div>
        <p className="faint">TTF, OTF or WOFF2. An uploaded font shows up in both lists.</p>
      </div>

      <div className="stack">
        <h3>Identity</h3>
        <div className="row">
          <label className="field grow">
            Handles (comma separated)
            <input value={handles} onChange={(e) => setHandles(e.target.value)} placeholder="@you, @yourcompany" />
          </label>
          <label className="field grow">
            Own domains (comma separated)
            <input value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="example.com" />
          </label>
        </div>
        <div className="row">
          {place("logo", "Logo placement", [["cover-closing", "Cover and closing"], ["all", "Every slide"], ["none", "Nowhere"]])}
          {place("headshot", "Headshot placement", [["cover-closing", "Cover and closing"], ["none", "Nowhere"]])}
          {place("handle", "Handle placement", [["cover-closing", "Cover and closing"], ["all", "Every slide"]])}
        </div>
      </div>

      <div className="row">
        <button type="button" className="primary" disabled={!!busy} onClick={() => void save()}>Save brand kit</button>
        <span className="faint">{busy}</span>
      </div>
    </section>
  );
}
