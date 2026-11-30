import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk.bundled.js";
import type { Diagram } from "../types";

export type Rect = { x: number; y: number; w: number; h: number };
/** A diagram laid out for one frame size, in frame pixels. `font` is the label size before `scale`. */
export type Laid = { scale: number; font: number; nodes: (Rect & { id: string })[]; groups: (Rect & { id: string })[]; edges: { points: [number, number][] }[]; dense: boolean };

// px at 1080 wide
const FONT = 34;
const MIN_FONT = 22;
const PAD = 24;
const MIN_W = 140;
const MAX_W = 420;
const CHAR = 0.55; // average glyph width as a share of the font size
const LINE = 1.25;
const GROUP_TOP = 56;
// A small diagram grows to fill the frame, up to this much.
const MAX_SCALE = 1.8;

// Where a diagram may sit in a frame: between the title band and the caption band, inside the side margins.
export function diagramArea(size: { width: number; height: number }): Rect {
  const s = Math.min(size.width, size.height) / 1080;
  const side = 88 * s;
  const top = 160 * s;
  const bottom = 260 * s;
  return { x: side, y: top, w: size.width - 2 * side, h: size.height - top - bottom };
}

// A box sized to its label: one line when it fits in the widest box, else two.
function boxSize(label: string, s: number) {
  const font = FONT * s;
  const oneLine = label.length * CHAR * font + 2 * PAD * s;
  const lines = oneLine > MAX_W * s ? 2 : 1;
  const w = lines === 1 ? Math.max(MIN_W * s, oneLine) : MAX_W * s;
  return { width: w, height: lines * font * LINE + 2 * PAD * s };
}

const elk = new ELK();

/**
 * Lays the diagram out top to bottom with ELK's layered algorithm, then scales it to fill the frame's diagram area (growing a small one up to 1.8×) and centres it.
 * When fitting takes labels below 22 px (at 1080 wide) the layout is marked dense; it still fits the frame.
 */
export async function layoutDiagram(d: Diagram, size: { width: number; height: number }): Promise<Laid> {
  const s = Math.min(size.width, size.height) / 1080;
  const groupOf = new Map(d.nodes.map((n) => [n.id, n.group && d.groups.some((g) => g.id === n.group) ? n.group : null]));
  const leaf = (id: string, label: string): ElkNode => ({ id, ...boxSize(label, s) });
  const firstStep = (id: string) => {
    const i = d.steps.findIndex((st) => st.nodeIds.includes(id));
    return i < 0 ? d.steps.length : i;
  };
  const ordered = [...d.nodes].sort((a, b) => firstStep(a.id) - firstStep(b.id));
  const edgesIn = (container: string | null): ElkExtendedEdge[] =>
    d.edges.flatMap((e, i) => {
      const a = groupOf.get(e.from);
      const b = groupOf.get(e.to);
      const home = a && a === b ? a : null;
      return home === container ? [{ id: `e${i}`, sources: [e.from], targets: [e.to] }] : [];
    });
  const spacing = {
    "elk.spacing.nodeNode": String(40 * s),
    "elk.layered.spacing.nodeNodeBetweenLayers": String(64 * s),
    "elk.spacing.edgeNode": String(20 * s),
  };
  const graph: ElkNode = {
    id: "root",
    // Model order is the order the steps introduce boxes: the flow reads top to bottom, and a loop's way back is the edge that returns to an earlier box.
    layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": "DOWN", "elk.edgeRouting": "ORTHOGONAL", "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
      ...spacing,
    },
    children: [
      ...d.groups
        .filter((g) => d.nodes.some((n) => groupOf.get(n.id) === g.id))
        .map((g): ElkNode => ({
          id: `group:${g.id}`,
          layoutOptions: { "elk.padding": `[top=${GROUP_TOP * s},left=${24 * s},bottom=${24 * s},right=${24 * s}]`, ...spacing },
          children: ordered.filter((n) => groupOf.get(n.id) === g.id).map((n) => leaf(n.id, n.label)),
          edges: edgesIn(g.id),
        })),
      ...ordered.filter((n) => !groupOf.get(n.id)).map((n) => leaf(n.id, n.label)),
    ],
    edges: edgesIn(null),
  };
  const out = await elk.layout(graph);

  // Absolute positions: children of a group are relative to it, and so are its edges.
  const nodes: (Rect & { id: string })[] = [];
  const groups: (Rect & { id: string })[] = [];
  const edges: { i: number; points: [number, number][] }[] = [];
  const collectEdges = (list: ElkExtendedEdge[] | undefined, ox: number, oy: number) => {
    for (const e of list ?? []) {
      const sec = e.sections?.[0];
      if (!sec) continue;
      const pts: [number, number][] = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p) => [p.x + ox, p.y + oy]);
      edges.push({ i: Number(e.id.slice(1)), points: pts });
    }
  };
  for (const c of out.children ?? []) {
    if (c.id.startsWith("group:")) {
      groups.push({ id: c.id.slice(6), x: c.x!, y: c.y!, w: c.width!, h: c.height! });
      for (const n of c.children ?? []) nodes.push({ id: n.id, x: c.x! + n.x!, y: c.y! + n.y!, w: n.width!, h: n.height! });
      collectEdges(c.edges, c.x!, c.y!);
    } else nodes.push({ id: c.id, x: c.x!, y: c.y!, w: c.width!, h: c.height! });
  }
  collectEdges(out.edges, 0, 0);

  const area = diagramArea(size);
  const gw = out.width ?? 1;
  const gh = out.height ?? 1;
  // A diagram that only fits with labels under the readable minimum is flagged as dense, but still drawn whole, never clipped.
  const scale = Math.min(MAX_SCALE, area.w / gw, area.h / gh);
  const dense = scale * FONT < MIN_FONT;
  const ox = area.x + (area.w - gw * scale) / 2;
  const oy = area.y + Math.max(0, (area.h - gh * scale) / 2);
  const place = <T extends Rect>(r: T): T => ({ ...r, x: ox + r.x * scale, y: oy + r.y * scale, w: r.w * scale, h: r.h * scale });

  return {
    scale,
    font: FONT * s,
    dense,
    // In the spec's order, so steps and templates can find boxes and arrows by index.
    nodes: d.nodes.map((n) => place(nodes.find((x) => x.id === n.id)!)),
    groups: groups.map(place),
    edges: d.edges.map((_, i) => ({ points: (edges.find((e) => e.i === i)?.points ?? []).map(([x, y]): [number, number] => [ox + x * scale, oy + y * scale]) })),
  };
}
