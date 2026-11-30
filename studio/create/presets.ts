import type { PresetId } from "../types";

export const PRESETS: Record<PresetId, { label: string; width: number; height: number; pdf: boolean }> = {
  "carousel-4x5": { label: "Carousel 4:5", width: 1080, height: 1350, pdf: true },
  square: { label: "Square", width: 1080, height: 1080, pdf: true },
  landscape: { label: "Landscape", width: 1600, height: 900, pdf: false },
};
