import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Motion } from "../style/motion";
import { SPEED_FACTOR } from "./timing";

// Inside a Deck, blocks enter one after another. Outside one (stills), nothing moves and every block shows its final state.
const MotionContext = createContext<Motion | null>(null);
export const MotionProvider = MotionContext.Provider;

const FIRST = 6;
const STAGGER = 5;
const LENGTH = 14;

// Transforms and opacity only: layout (and so text fitting) is the same on every frame.
function useEntrance(i: number): CSSProperties {
  const motion = useContext(MotionContext);
  const frame = useCurrentFrame();
  if (!motion || motion.entrance === "none") return {};
  const k = SPEED_FACTOR[motion.speed];
  const start = (FIRST + STAGGER * i) * k;
  const t = interpolate(frame, [start, start + LENGTH * k], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const eased = 1 - (1 - t) ** 3;
  return motion.entrance === "fade" ? { opacity: eased } : { opacity: eased, transform: `translateY(${(1 - eased) * 40}px)` };
}

// Scale for a key number: springs from 0.85 to 1 as its block enters, when emphasis is on.
function useEmphasis(i: number, on: boolean): string | null {
  const motion = useContext(MotionContext);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!on || !motion || !motion.emphasis) return null;
  const k = SPEED_FACTOR[motion.speed];
  const s = spring({ frame: frame - (FIRST + STAGGER * i) * k, fps, config: { damping: 12, mass: 0.6 }, durationInFrames: Math.round(24 * k) });
  return `scale(${0.85 + 0.15 * s})`;
}

/**
 * One block of a slide; `i` is its place in the entrance order. It takes the block's place in the layout (pass the block's flex as `style`),
 * so stills and deck frames lay out the same. `emphasis` marks a key number.
 */
export function Reveal({ i, style, emphasis = false, children }: { i: number; style?: CSSProperties; emphasis?: boolean; children: ReactNode }) {
  const enter = useEntrance(i);
  const scale = useEmphasis(i, emphasis);
  const transform = [enter.transform, scale].filter(Boolean).join(" ") || undefined;
  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: 0, ...style, opacity: enter.opacity, transform, transformOrigin: scale ? "left center" : undefined }}>
      {children}
    </div>
  );
}
