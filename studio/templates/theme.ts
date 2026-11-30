import type { CSSProperties } from "react";
import type { BrandKit } from "../style/store";

// The only file in templates/ allowed color values. Everything else reads these variables.
export function themeVars(kit: BrandKit, fonts: { heading: string; body: string }): CSSProperties {
  const c = kit.colors;
  return {
    "--primary": c.primary,
    "--accent": c.accent,
    "--surface": c.surface,
    "--text": c.text,
    "--muted": c.muted,
    "--take-bg": `color-mix(in srgb, ${c.accent} 14%, ${c.surface})`,
    "--rule": `color-mix(in srgb, ${c.muted} 30%, ${c.surface})`,
    "--font-heading": `"${fonts.heading}", sans-serif`,
    "--font-body": `"${fonts.body}", sans-serif`,
  } as CSSProperties;
}
