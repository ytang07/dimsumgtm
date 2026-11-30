import type { Diagram, Passage } from "../types";

// Words that carry no meaning in a box label.
const STOP = new Set(["a", "an", "the", "of", "to", "and", "or", "for", "in", "on", "with", "by", "from", "into", "as", "at", "is", "are", "be", "it", "its", "via", "per"]);

// Crude singular: enough to match "traces" to "trace" and "policies" to "policy".
function singular(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w))
    .map(singular);

/** True when every meaningful word of `label` appears somewhere in `text`. */
export function labelFound(label: string, text: string): boolean {
  const have = new Set(words(text));
  return words(label).every((w) => have.has(w));
}

export const notFound = (label: string) => `Not in the figure or text: ${label}`;

/**
 * Names every box whose label isn't in the figure's caption and description (for a redraw) or in the sources' text.
 * This guards against a redraw that shows a box the paper never had.
 */
export function checkLabels(d: Diagram, from: { figureText: string; passages: Map<number, Passage> }): string[] {
  const text = [d.sourceImageId != null ? from.figureText : "", ...[...from.passages.values()].map((p) => p.text)].join("\n");
  return d.nodes.filter((n) => !labelFound(n.label, text)).map((n) => notFound(n.label));
}
