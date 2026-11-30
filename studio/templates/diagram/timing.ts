import type { Motion } from "../../style/motion";
import type { Diagram } from "../../types";

// Browser-safe: the DiagramVideo composition and the server both time videos with this.
export const SPEED_FACTOR: Record<Motion["speed"], number> = { slow: 1.3, normal: 1, fast: 0.8 };
const TITLE = 2;
const HOLD = 3;
const OUTRO = 2.5;
const TRANSITION = 0.5;
const STEP_BASE = 2.5;
const PER_WORD = 0.3;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export type DiagramTiming = { title: number; steps: number[]; hold: number; length: number };

/**
 * Frames for each diagram (a title card, its steps, then a hold on the whole diagram), the outro, and the transitions
 * between them, which overlap their neighbours.
 */
export function diagramTiming(diagrams: Pick<Diagram, "steps">[], motion: Pick<Motion, "speed" | "transition">, fps: number, outro: boolean) {
  const f = (sec: number) => Math.round(sec * fps);
  const k = SPEED_FACTOR[motion.speed];
  const per: DiagramTiming[] = diagrams.map((d) => {
    const steps = d.steps.map((s) => f((STEP_BASE + PER_WORD * words(s.caption)) * k));
    const title = f(TITLE);
    const hold = f(HOLD);
    return { title, steps, hold, length: title + steps.reduce((a, b) => a + b, 0) + hold };
  });
  const outroFrames = outro ? f(OUTRO) : 0;
  const pieces = per.length + (outro ? 1 : 0);
  const transition = motion.transition === "none" || pieces < 2 ? 0 : f(TRANSITION);
  const total = per.reduce((a, d) => a + d.length, 0) + outroFrames - transition * Math.max(0, pieces - 1);
  return { diagrams: per, outro: outroFrames, transition, total: Math.max(1, total) };
}
