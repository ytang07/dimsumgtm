import type { LayoutId, Slide, SourceImage } from "../../api";
import { Claims, type PassageLoader } from "./Claims";
import { LAYOUT_FIELDS, LAYOUT_IDS, LAYOUT_NAMES, slotsFor, type SlotField } from "./slots";

export interface FigureOption extends SourceImage { sourceTitle: string }

const imageLabel = (im: FigureOption) => `${im.sourceTitle} · image ${im.n}${im.caption ? ` — ${im.caption}` : im.description ? ` — ${im.description}` : ""}`.slice(0, 120);

function SlotInput({ field, value, onChange, disabled }: { field: SlotField; value: unknown; onChange: (v: unknown) => void; disabled: boolean }) {
  if (field.auto) {
    return typeof value === "string" ? (
      <div className="field">
        {field.label}
        <span className="faint">{value} (filled in from your sources)</span>
      </div>
    ) : null;
  }
  if (field.list) {
    const items = Array.isArray(value) ? (value as string[]) : [];
    return (
      <fieldset className="slot-list" disabled={disabled}>
        <legend>{field.label}</legend>
        {items.map((it, i) => (
          <div key={i} className="row">
            <input className="grow" aria-label={`${field.label} ${i + 1}`} value={it} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
            <button type="button" className="quiet" disabled={items.length <= field.list!.min} onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>Remove</button>
          </div>
        ))}
        {items.length < field.list.max && <button type="button" className="quiet" onClick={() => onChange([...items, ""])}>Add item</button>}
      </fieldset>
    );
  }
  if (field.cells) {
    const cells = Array.isArray(value) ? (value as { label: string; text: string }[]) : [];
    const setCell = (i: number, patch: Partial<{ label: string; text: string }>) => onChange(cells.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    return (
      <fieldset className="slot-grid" disabled={disabled}>
        <legend>Cells (2×2)</legend>
        {cells.map((c, i) => (
          <div key={i} className="slot-pair">
            <input aria-label={`${field.label} ${i + 1} label`} placeholder="Label" value={c?.label ?? ""} onChange={(e) => setCell(i, { label: e.target.value })} />
            <textarea rows={2} aria-label={`${field.label} ${i + 1} text`} value={c?.text ?? ""} onChange={(e) => setCell(i, { text: e.target.value })} />
          </div>
        ))}
      </fieldset>
    );
  }
  if (field.pair) {
    const v = (value && typeof value === "object" ? value : { label: "", text: "" }) as { label: string; text: string };
    return (
      <fieldset className="slot-pair" disabled={disabled}>
        <legend>{field.label}</legend>
        <input aria-label={`${field.label} label`} placeholder="Label" value={v.label ?? ""} onChange={(e) => onChange({ ...v, label: e.target.value })} />
        <textarea rows={2} aria-label={`${field.label} text`} value={v.text ?? ""} onChange={(e) => onChange({ ...v, text: e.target.value })} />
      </fieldset>
    );
  }
  const text = typeof value === "string" ? value : "";
  return (
    <label className="field">
      {field.label}
      {field.optional && <span className="visually-hidden"> (optional)</span>}
      {field.long ? (
        <textarea rows={3} value={text} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input value={text} disabled={disabled} placeholder={field.optional ? "Optional" : undefined} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

export function SlideRow(props: {
  slide: Slide;
  index: number;
  count: number;
  images: FigureOption[];
  preview: string | null;
  previewNote: string | null;
  disabled: boolean;
  onChange: (s: Slide) => void;
  onMove: (d: -1 | 1) => void;
  onCut: () => void;
  onAddAfter: () => void;
  load: PassageLoader;
  onKeep?: (claim: number) => void;
  keepDisabled: boolean;
}) {
  const { slide, index, count, images, disabled, onChange } = props;
  const set = (patch: Partial<Slide>) => onChange({ ...slide, ...patch });
  const worthy = images.filter((im) => im.slideWorthy);
  const other = images.filter((im) => !im.slideWorthy);
  const figure = images.find((im) => im.id === slide.figureImageId);
  return (
    <li className="script-row">
      <div className="script-preview">
        {props.preview ? <img src={props.preview} alt={`Preview of slide ${index + 1}`} /> : <div className="preview-empty">No preview yet</div>}
        {props.previewNote && <span className="faint">{props.previewNote}</span>}
      </div>
      <div className="stack script-body">
        <div className="row">
          <span className="slide-n">{index + 1}</span>
          <label className="field">
            <span className="visually-hidden">Layout of slide {index + 1}</span>
            <select value={slide.layout} disabled={disabled} onChange={(e) => {
              const layout = e.target.value as LayoutId;
              set({ layout, slots: slotsFor(layout, slide.slots) });
            }}>
              {LAYOUT_IDS.map((l) => <option key={l} value={l}>{LAYOUT_NAMES[l]}</option>)}
            </select>
          </label>
          <span className="grow" />
          <div className="row slide-tools">
            <button type="button" className="quiet" disabled={disabled || index === 0} onClick={() => props.onMove(-1)} aria-label={`Move slide ${index + 1} up`}>↑ Up</button>
            <button type="button" className="quiet" disabled={disabled || index === count - 1} onClick={() => props.onMove(1)} aria-label={`Move slide ${index + 1} down`}>↓ Down</button>
            <button type="button" className="quiet" disabled={disabled} onClick={props.onAddAfter} aria-label={`Add a slide after slide ${index + 1}`}>+ Add after</button>
            <button type="button" className="quiet danger" disabled={disabled || count <= 2} onClick={props.onCut} aria-label={`Cut slide ${index + 1}`}>Cut</button>
          </div>
        </div>
        <div className="slots">
          {LAYOUT_FIELDS[slide.layout].map((f) => (
            <SlotInput key={f.key} field={f} value={slide.slots[f.key]} disabled={disabled} onChange={(v) => set({ slots: { ...slide.slots, [f.key]: v } })} />
          ))}
        </div>
        {(images.length > 0 || slide.layout === "figure") && (
          <div className="row figure-pick">
            {figure && <img className="thumb" src={`/api/studio/images/${figure.id}`} alt="" />}
            <label className="field grow">
              Figure
              <select value={slide.figureImageId ?? ""} disabled={disabled} onChange={(e) => set({ figureImageId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">No figure</option>
                {worthy.length > 0 && <optgroup label="Slide-worthy">{worthy.map((im) => <option key={im.id} value={im.id}>{imageLabel(im)}</option>)}</optgroup>}
                {other.length > 0 && <optgroup label="Other images">{other.map((im) => <option key={im.id} value={im.id}>{imageLabel(im)}</option>)}</optgroup>}
              </select>
            </label>
          </div>
        )}
        {slide.take !== null ? (
          <div className="take">
            <div className="row">
              <span className="tag user">My take</span>
              <span className="faint grow">Your opinion. Not traced to a source.</span>
              <button type="button" className="quiet danger" disabled={disabled} onClick={() => set({ take: null })}>Remove take</button>
            </div>
            <textarea rows={2} aria-label={`My take on slide ${index + 1}`} value={slide.take} disabled={disabled} onChange={(e) => set({ take: e.target.value })} />
          </div>
        ) : (
          <div>
            <button type="button" className="quiet" disabled={disabled} onClick={() => set({ take: "" })}>Add my take</button>
          </div>
        )}
        <Claims claims={slide.claims} load={props.load} onKeep={props.onKeep} keepDisabled={props.keepDisabled} />
      </div>
    </li>
  );
}
