import type { CSSProperties } from "react";

// Shared type styles. Colors and fonts come only from the theme variables.
export const headline: CSSProperties = { fontFamily: "var(--font-heading)", fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.01em", color: "var(--fg)" };
export const body: CSSProperties = { fontFamily: "var(--font-body)", fontWeight: 400, lineHeight: 1.35, color: "var(--fg)" };
export const muted: CSSProperties = { ...body, color: "var(--fg-muted)" };
export const label = (s: number): CSSProperties => ({ fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 26 * s, letterSpacing: "0.08em", textTransform: "uppercase" });
export const column = (gap: number): CSSProperties => ({ display: "flex", flexDirection: "column", gap, minHeight: 0 });
export const bar = (s: number): CSSProperties => ({ width: 120 * s, height: 12 * s, borderRadius: 6 * s, background: "var(--accent)", flexShrink: 0 });
