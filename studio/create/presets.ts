import type { Format, PresetId } from "../types";

export const PRESETS: Record<PresetId, { label: string; width: number; height: number; pdf: boolean; formats: Format[] }> = {
  "carousel-4x5": { label: "4:5 · Instagram, LinkedIn", width: 1080, height: 1350, pdf: true, formats: ["carousel", "infographic", "diagram"] },
  "carousel-3x4": { label: "3:4 · RedNote", width: 1080, height: 1440, pdf: true, formats: ["carousel", "infographic", "diagram"] },
  "shorts-9x16": { label: "9:16 · YouTube Shorts", width: 1080, height: 1920, pdf: false, formats: ["diagram"] },
  square: { label: "Square", width: 1080, height: 1080, pdf: true, formats: ["carousel"] },
  landscape: { label: "Landscape", width: 1600, height: 900, pdf: false, formats: ["carousel"] },
};

// The ticked presets that serve a format, in the project's order.
export const presetsFor = (presets: PresetId[], format: Format): PresetId[] => presets.filter((p) => PRESETS[p]?.formats.includes(format));
