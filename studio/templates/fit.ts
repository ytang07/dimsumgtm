import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefCallback } from "react";
import { continueRender, delayRender } from "remotion";

// contentShare: how much of the slide's content area a measured layout's content fills at its natural height (null when the layout doesn't measure it).
export type FitReport = { overflow: string[]; shrunk: string[]; figureTooSmall: boolean; contentShare: number | null };
export type Role = "headline" | "body";

// px at width 1080: [max, min]
const RANGE: Record<Role, [number, number]> = { headline: [88, 44], body: [40, 28] };
const STEP = 0.96;
const MIN_FIGURE_SHARE = 0.3;
const MIN_FIGURE_WIDTH = 500;

type Entry = { role: Role; el: HTMLElement | null };
interface Fit {
  slot(name: string, role: Role): { ref: RefCallback<HTMLElement>; style: CSSProperties };
  figure: RefCallback<HTMLImageElement>;
  figureLoaded(): void;
  content: RefCallback<HTMLElement>;
}
const FitContext = createContext<Fit | null>(null);
export const FitProvider = FitContext.Provider;

export function useSlot(name: string, role: Role) {
  const fit = useContext(FitContext);
  if (!fit) throw new Error("useSlot outside a FitProvider");
  return fit.slot(name, role);
}
export const useFigure = () => useContext(FitContext)!;
/** Put on a layout's content wrapper to have its fill share reported (comparison, infographic points). */
export const useContentBox = () => useContext(FitContext)!.content;

// The box's height if nothing in it stretched: flex children of column boxes take their content height. Styles are restored afterwards.
function naturalShare(box: HTMLElement): number | null {
  const area = box.parentElement?.clientHeight ?? 0;
  if (!area) return null;
  const els = [box, ...box.querySelectorAll<HTMLElement>("*")];
  const saved = els.map((el) => el.style.cssText);
  for (const el of els) {
    const parent = el.parentElement;
    if (parent && getComputedStyle(parent).flexDirection === "column") {
      el.style.flexGrow = "0";
      el.style.flexBasis = "auto";
    }
  }
  const natural = box.offsetHeight;
  els.forEach((el, i) => (el.style.cssText = saved[i]));
  return Math.min(1, natural / area);
}

// A slot is the bounded box; its first child is the text at natural height.
function overflows(box: HTMLElement): boolean {
  const inner = box.firstElementChild as HTMLElement | null;
  if (!inner) return false;
  return inner.offsetHeight > box.clientHeight + 1 || inner.scrollWidth > box.clientWidth + 1;
}

// Shown on the figure's box with object-fit: contain, so the drawn image is the contained rect.
function drawnHeight(img: HTMLImageElement): number {
  const { naturalWidth: w, naturalHeight: h, clientWidth: bw, clientHeight: bh } = img;
  if (!w || !h) return 0;
  return Math.min(bh, (bw * h) / w);
}

/**
 * Steps each slot's font size down 4% at a time from its role's max to its min until it fits.
 * Holds the render until settled, then prints one STUDIO_FIT line for the renderer.
 */
export function useFit(opts: { scale: number; slideHeight: number; ready: boolean; figure: "none" | "missing" | "loading" }): Fit {
  const { scale, slideHeight, ready } = opts;
  const [handle] = useState(() => delayRender("Fitting slide text"));
  const entries = useRef(new Map<string, Entry>());
  const figureEl = useRef<HTMLImageElement | null>(null);
  const contentEl = useRef<HTMLElement | null>(null);
  const [figureLoaded, setFigureLoaded] = useState(opts.figure !== "loading");
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [settled, setSettled] = useState(false);
  const done = useRef(false);

  const range = (role: Role) => RANGE[role].map((v) => v * scale) as [number, number];

  const slot = (name: string, role: Role) => {
    if (!entries.current.has(name)) entries.current.set(name, { role, el: null });
    return {
      ref: (el: HTMLElement | null) => void (entries.current.get(name)!.el = el),
      style: { fontSize: sizes[name] ?? range(role)[0], overflow: "hidden", minHeight: 0 } as CSSProperties,
    };
  };

  useLayoutEffect(() => {
    if (!ready || !figureLoaded || done.current) return;
    done.current = true;
    const live = [...entries.current].filter(([, e]) => e.el) as [string, Entry & { el: HTMLElement }][];
    const next: Record<string, number> = {};
    for (const [name, e] of live) e.el.style.fontSize = `${(next[name] = range(e.role)[0])}px`;
    // Boxes share space, so keep stepping until a full pass changes nothing.
    for (let changed = true; changed; ) {
      changed = false;
      for (const [name, e] of live) {
        const min = range(e.role)[1];
        if (next[name] > min && overflows(e.el)) {
          next[name] = Math.max(min, next[name] * STEP);
          e.el.style.fontSize = `${next[name]}px`;
          changed = true;
        }
      }
    }
    const img = figureEl.current;
    const report: FitReport = {
      overflow: live.filter(([, e]) => overflows(e.el)).map(([n]) => n),
      shrunk: live.filter(([n, e]) => next[n] < range(e.role)[0]).map(([n]) => n),
      figureTooSmall: opts.figure === "missing" || (!!img && (drawnHeight(img) < MIN_FIGURE_SHARE * slideHeight || img.naturalWidth < MIN_FIGURE_WIDTH)),
      contentShare: contentEl.current ? naturalShare(contentEl.current) : null,
    };
    setSizes(next);
    setSettled(true);
    console.log("STUDIO_FIT " + JSON.stringify(report));
  }, [ready, figureLoaded]);

  useEffect(() => {
    if (settled) continueRender(handle);
  }, [settled]);

  return {
    slot,
    figure: useCallback((el: HTMLImageElement | null) => void (figureEl.current = el), []),
    figureLoaded: () => setFigureLoaded(true),
    content: useCallback((el: HTMLElement | null) => void (contentEl.current = el), []),
  };
}
