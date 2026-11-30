import type { LayoutId } from "../../api";

// The editable slots of each layout, mirroring studio/templates/layouts.ts.
export type SlotField = { key: string; label: string; long?: boolean; optional?: boolean; list?: { min: number; max: number }; pair?: true; cells?: number; auto?: true };
export const LAYOUT_FIELDS: Record<LayoutId, SlotField[]> = {
  cover: [{ key: "hook", label: "Hook" }, { key: "subhook", label: "Subhook", optional: true }],
  point: [{ key: "heading", label: "Heading" }, { key: "body", label: "Body", long: true }],
  list: [{ key: "heading", label: "Heading" }, { key: "items", label: "Items", list: { min: 3, max: 3 } }],
  grid: [{ key: "heading", label: "Heading" }, { key: "cells", label: "Cell", cells: 4 }],
  stat: [{ key: "value", label: "Number" }, { key: "label", label: "Label" }, { key: "context", label: "Context", optional: true }],
  quote: [{ key: "quote", label: "Quote", long: true }, { key: "attribution", label: "Attribution" }],
  figure: [{ key: "heading", label: "Heading", optional: true }, { key: "caption", label: "Caption" }],
  comparison: [{ key: "heading", label: "Heading" }, { key: "left", label: "Left", pair: true }, { key: "right", label: "Right", pair: true }],
  closing: [{ key: "cta", label: "Call to action" }, { key: "credits", label: "Credits", optional: true, auto: true }],
};
export const LAYOUT_NAMES: Record<LayoutId, string> = { cover: "Cover", point: "Point", list: "List", grid: "Grid (2×2)", stat: "Stat", quote: "Quote", figure: "Figure", comparison: "Comparison", closing: "Closing" };
export const LAYOUT_IDS = Object.keys(LAYOUT_FIELDS) as LayoutId[];

const empty = (f: SlotField): unknown => (f.list ? Array(f.list.min).fill("") : f.cells ? Array.from({ length: f.cells }, () => ({ label: "", text: "" })) : f.pair ? { label: "", text: "" } : "");

// Slots for a layout switch: matching keys carry over, required ones start empty.
export function slotsFor(layout: LayoutId, from: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of LAYOUT_FIELDS[layout]) {
    if (f.auto) continue;
    const v = from[f.key];
    if (v !== undefined && (f.list || f.cells ? Array.isArray(v) : f.pair ? typeof v === "object" && v !== null : typeof v === "string")) out[f.key] = v;
    else if (!f.optional) out[f.key] = empty(f);
  }
  return out;
}

// Optional slots left blank are dropped, so the server's checks see them as absent. Credits are filled in by the server.
export function cleanSlots(layout: LayoutId, slots: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of LAYOUT_FIELDS[layout]) {
    if (f.auto) continue;
    const v = slots[f.key];
    if (f.list) out[f.key] = (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter(Boolean);
    else if (f.pair || f.cells) out[f.key] = v;
    else if (typeof v === "string" && v.trim()) out[f.key] = v.trim();
    else if (!f.optional) out[f.key] = "";
  }
  return out;
}

// Required slots left empty, by label, so a save can say what's missing before the server does.
export function missingSlots(layout: LayoutId, slots: Record<string, unknown>): string[] {
  const blank = (v: unknown) => typeof v !== "string" || !v.trim();
  return LAYOUT_FIELDS[layout]
    .filter((f) => {
      if (f.optional || f.auto) return false;
      const v = slots[f.key];
      if (f.list) return (Array.isArray(v) ? v.filter((x) => !blank(x)).length : 0) < f.list.min;
      if (f.pair) return !v || typeof v !== "object" || blank((v as any).label) || blank((v as any).text);
      if (f.cells) return !Array.isArray(v) || v.length !== f.cells || v.some((c: any) => !c || blank(c.label) || blank(c.text));
      return blank(v);
    })
    .map((f) => (f.list ? `at least ${f.list.min} ${f.label.toLowerCase()}` : f.label.toLowerCase()));
}
