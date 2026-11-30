import { z } from "zod";
import type { LayoutId } from "../types";

// Browser-safe: the server validates the model's slots with these, and the templates render them.
const text = z.string().trim().min(1);
const side = z.object({ label: text, text });

export const LAYOUTS: Record<LayoutId, { slots: z.ZodObject; needsFigure: boolean; factual: boolean }> = {
  cover: { slots: z.object({ hook: text, subhook: text.optional() }), needsFigure: false, factual: false },
  point: { slots: z.object({ heading: text, body: text }), needsFigure: false, factual: true },
  // Yujian's rule: a one-column list has 3 points; 4 points go in a 2×2 grid.
  list: { slots: z.object({ heading: text, items: z.array(text).length(3) }), needsFigure: false, factual: true },
  grid: { slots: z.object({ heading: text, cells: z.array(side).length(4) }), needsFigure: false, factual: true },
  stat: { slots: z.object({ value: text, label: text, context: text.optional() }), needsFigure: false, factual: true },
  quote: { slots: z.object({ quote: text, attribution: text }), needsFigure: false, factual: true },
  figure: { slots: z.object({ heading: text.optional(), caption: text }), needsFigure: true, factual: true },
  comparison: { slots: z.object({ heading: text, left: side, right: side }), needsFigure: false, factual: true },
  closing: { slots: z.object({ cta: text, credits: text.optional() }), needsFigure: false, factual: false },
};
