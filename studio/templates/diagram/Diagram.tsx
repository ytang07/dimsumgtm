import type { CSSProperties } from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { Laid } from "../../create/layout";
import type { Motion } from "../../style/motion";
import type { Diagram, NodeKind } from "../../types";
import { body, headline, label } from "../styles";
import { SPEED_FACTOR, type DiagramTiming } from "./timing";

const ENTER = 12;
const DRAW = 12;
const DRAW_DELAY = 6;
const PULSE = 18;
const DIM = 0.55;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (t: number) => 1 - (1 - t) ** 3;

// Box looks come from the brand roles only.
const KIND: Record<NodeKind, CSSProperties> = {
  process: { background: "var(--primary)", color: "var(--surface)" },
  model: { background: "var(--primary)", color: "var(--surface)" },
  tool: { background: "var(--surface)", color: "var(--text)", outline: "var(--accent)" } as CSSProperties,
  store: { background: "var(--surface)", color: "var(--text)", outline: "var(--accent)" } as CSSProperties,
  input: { background: "var(--surface)", color: "var(--text)", outline: "var(--text)" } as CSSProperties,
  output: { background: "var(--surface)", color: "var(--text)", outline: "var(--text)" } as CSSProperties,
  actor: { background: "var(--surface)", color: "var(--text)", outline: "var(--text)" } as CSSProperties,
  decision: { background: "var(--accent)", color: "var(--text)" },
};

// A point a share `q` of the way along a polyline.
function along(points: [number, number][], q: number): [number, number] {
  const segs = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let left = q * segs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < segs.length; i++) {
    if (left <= segs[i] || i === segs.length - 1) {
      const t = segs[i] ? Math.min(1, left / segs[i]) : 0;
      return [points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t];
    }
    left -= segs[i];
  }
  return points[0];
}

/**
 * One diagram's part of the video: a title card, then its steps building the diagram up, then a hold on all of it.
 * `at` overrides the frame, so a still of the finished diagram can be taken.
 */
// Text sizes (px at 1080 wide): the video's, and a slide's, where the diagram matters more than the words.
export const SCENE_TEXT = { video: { title: 44, caption: 38 }, slide: { title: 56, caption: 32 } };

export function DiagramScene(props: { d: Diagram; laid: Laid; note: string | null; timing: DiagramTiming; motion: Motion; s: number; size: { width: number; height: number }; at?: number; text?: { title: number; caption: number } }) {
  const text = props.text ?? SCENE_TEXT.video;
  const { d, laid, timing, motion, s, size } = props;
  const current = useCurrentFrame();
  const frame = props.at ?? current;
  const k = SPEED_FACTOR[motion.speed];

  // The title card is still: the video's first frame is its thumbnail.
  if (frame < timing.title) {
    return (
      <AbsoluteFill style={{ background: "var(--primary)", padding: 96 * s, justifyContent: "center", gap: 32 * s, "--fg": "var(--surface)" } as CSSProperties}>
        <div style={{ width: 120 * s, height: 12 * s, borderRadius: 6 * s, background: "var(--accent)" }} />
        <div style={{ ...headline, fontSize: 84 * s }}>{d.title}</div>
        <div style={{ ...body, fontSize: 36 * s, color: "var(--surface)", opacity: 0.85 }}>{props.note ?? "How it works"}</div>
      </AbsoluteFill>
    );
  }

  const stepStarts: number[] = [];
  timing.steps.reduce((at, len) => (stepStarts.push(at), at + len), 0);
  const into = frame - timing.title;
  const holding = into >= timing.steps.reduce((a, b) => a + b, 0);
  const step = holding ? d.steps.length : Math.max(0, stepStarts.findLastIndex((st) => st <= into));
  const firstStep = (has: (s: Diagram["steps"][number]) => boolean) => d.steps.findIndex(has);

  const appear = (first: number, delay = 0, len = ENTER) => (first < 0 || first > step ? -1 : holding || first < step ? 1 : clamp01((into - stepStarts[first] - delay) / (len * k)));
  const font = laid.font * laid.scale;
  const caption = holding ? d.title : d.steps[step]?.caption ?? "";

  return (
    <AbsoluteFill style={{ background: "var(--surface)", "--fg": "var(--text)", "--fg-muted": "var(--muted)" } as CSSProperties}>
      <div style={{ position: "absolute", left: 88 * s, right: 88 * s, top: 56 * s, height: 80 * s, display: "flex", alignItems: "center", gap: 20 * s }}>
        <div style={{ width: 14 * s, height: 56 * s, borderRadius: 7 * s, background: "var(--accent)" }} />
        <div style={{ ...headline, fontSize: text.title * s }}>{d.title}</div>
      </div>

      {laid.groups.map((g) => {
        const group = d.groups.find((x) => x.id === g.id);
        const first = firstStep((st) => st.nodeIds.some((id) => d.nodes.find((n) => n.id === id)?.group === g.id));
        const p = appear(first);
        return p < 0 ? null : (
          <div key={g.id} style={{ position: "absolute", left: g.x, top: g.y, width: g.w, height: g.h, border: `${3 * s}px dashed var(--muted)`, borderRadius: 18 * s, opacity: ease(p) }} />
        );
      })}

      <svg width={size.width} height={size.height} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: "var(--muted)" }} />
          </marker>
        </defs>
        {laid.edges.map((e, i) => {
          if (e.points.length < 2) return null;
          const p = appear(firstStep((st) => st.edgeIds.includes(i)), DRAW_DELAY, DRAW);
          if (p < 0) return null;
          const pulse = motion.emphasis && !holding ? clamp01((into - stepStarts[step] - DRAW_DELAY) / (PULSE * k)) : 1;
          const showPulse = d.steps[step]?.edgeIds.includes(i) && pulse > 0 && pulse < 1;
          const [px, py] = showPulse ? along(e.points, ease(pulse)) : [0, 0];
          const lbl = d.edges[i]?.label;
          const mid = along(e.points, 0.5);
          return (
            <g key={i}>
              <polyline points={e.points.map((pt) => pt.join(",")).join(" ")} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - ease(p)} style={{ fill: "none", stroke: "var(--muted)", strokeWidth: 4 * s * Math.max(laid.scale, 0.7) }} markerEnd={p >= 1 ? "url(#arrow)" : undefined} />
              {showPulse ? <circle cx={px} cy={py} r={10 * s} style={{ fill: "var(--accent)" }} /> : null}
              {lbl && p >= 1 ? (
                <text x={mid[0] + 10 * s} y={mid[1]} style={{ ...body, fontSize: font * 0.7, fill: "var(--muted)" } as CSSProperties} dominantBaseline="middle">{lbl}</text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Group labels sit above the arrows, so a line through the top of a group passes behind its name. */}
      {laid.groups.map((g) => {
        const group = d.groups.find((x) => x.id === g.id);
        const p = appear(firstStep((st) => st.nodeIds.some((id) => d.nodes.find((n) => n.id === id)?.group === g.id)));
        return p < 0 ? null : (
          <div key={g.id} style={{ ...label(s), fontSize: 20 * s * Math.max(laid.scale, 0.8), color: "var(--muted)", position: "absolute", left: g.x + 14 * s, top: g.y + 10 * s, background: "var(--surface)", padding: `${2 * s}px ${8 * s}px`, opacity: ease(p) }}>{group?.label}</div>
        );
      })}

      {laid.nodes.map((box, i) => {
        const n = d.nodes[i];
        const first = firstStep((st) => st.nodeIds.includes(n.id));
        const p = appear(first);
        if (p < 0) return null;
        const t = ease(p);
        const enter: CSSProperties = motion.entrance === "none" ? {} : motion.entrance === "fade" ? { opacity: t } : { opacity: t, transform: `translateY(${(1 - t) * 30 * s}px)` };
        const isNow = !holding && first === step;
        const look = KIND[n.kind];
        const outline = (look as { outline?: string }).outline;
        return (
          <div
            key={n.id}
            style={{
              position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: 16 * s * laid.scale + 4,
              background: look.background, color: look.color, border: outline ? `${4 * s}px solid ${outline}` : undefined,
              display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", boxSizing: "border-box", padding: `0 ${12 * s}px`,
              boxShadow: isNow ? `0 0 0 ${6 * s}px var(--accent)` : undefined,
              ...enter,
              ...(!holding && first < step ? { opacity: DIM } : {}),
            }}
          >
            <span style={{ ...body, color: "inherit", fontWeight: 700, fontSize: font, lineHeight: 1.25 }}>{n.label}</span>
          </div>
        );
      })}

      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 220 * s, background: "var(--take-bg)", borderTop: `${8 * s}px solid var(--accent)`, padding: `${28 * s}px ${88 * s}px`, display: "flex", flexDirection: "column", gap: 10 * s, boxSizing: "border-box" }}>
        {!holding ? <div style={{ ...label(s), color: "var(--primary)" }}>{`${step + 1} / ${d.steps.length}`}</div> : null}
        <div style={{ ...body, fontSize: text.caption * s, lineHeight: 1.3 }}>{caption}</div>
      </div>
    </AbsoluteFill>
  );
}
