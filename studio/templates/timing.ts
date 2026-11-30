import type { Motion } from "../style/motion";
import type { Slide } from "../types";

// Browser-safe: the Deck composition and the server both time slides with these.
export const SPEED_FACTOR: Record<Motion["speed"], number> = { slow: 1.3, normal: 1, fast: 0.8 };
export const TRANSITION_SECONDS = 0.5;
const BASE = 2.5;
const PER_WORD = 0.32;
const MIN = 3.5;
const MAX = 9;

type Timed = Pick<Slide, "slots" | "take">;

const words = (v: unknown): number => {
  if (typeof v === "string") return v.trim() ? v.trim().split(/\s+/).length : 0;
  if (Array.isArray(v)) return v.reduce((k: number, x) => k + words(x), 0);
  if (v && typeof v === "object") return Object.values(v).reduce((k: number, x) => k + words(x), 0);
  return 0;
};

export const slideWords = (slide: Timed): number => words(slide.slots) + words(slide.take);

// Seconds a slide holds: long enough to read, never a crawl.
export function slideSeconds(slide: Timed, speed: Motion["speed"]): number {
  return Math.min(MAX, Math.max(MIN, BASE + PER_WORD * slideWords(slide))) * SPEED_FACTOR[speed];
}

export function deckTiming(slides: Timed[], motion: Pick<Motion, "speed" | "transition">, fps: number) {
  const slideFrames = slides.map((s) => Math.round(slideSeconds(s, motion.speed) * fps));
  const transitionFrames = motion.transition === "none" || slides.length < 2 ? 0 : Math.round(TRANSITION_SECONDS * fps);
  const total = slideFrames.reduce((a, b) => a + b, 0) - transitionFrames * Math.max(0, slides.length - 1);
  return { slideFrames, transitionFrames, total: Math.max(1, total) };
}
