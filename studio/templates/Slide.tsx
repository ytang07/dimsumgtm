import type { CSSProperties, ComponentType } from "react";
import { AbsoluteFill, Img } from "remotion";
import type { BrandKit } from "../style/store";
import type { Slide as SlideData } from "../types";
import { FitProvider, useFit } from "./fit";
import { useBrandFonts } from "./fonts";
import { Closing } from "./layouts/Closing";
import { Comparison } from "./layouts/Comparison";
import { Cover } from "./layouts/Cover";
import { Figure } from "./layouts/Figure";
import { Grid } from "./layouts/Grid";
import { List } from "./layouts/List";
import { Point } from "./layouts/Point";
import { Quote } from "./layouts/Quote";
import { Stat } from "./layouts/Stat";
import type { LayoutProps } from "./layouts/types";
import { Text } from "./Text";
import { body, label } from "./styles";
import { themeVars } from "./theme";

export type SlideProps = {
  slide: Pick<SlideData, "n" | "layout" | "slots" | "take">;
  figureUrl: string | null;
  brand: { kit: BrandKit; logoUrl: string | null; headshotUrl: string | null; fontUrls: { heading?: string; body?: string } };
  preset: { width: number; height: number };
  isFirst: boolean;
  isLast: boolean;
};

const LAYOUT_VIEWS: Record<SlideData["layout"], ComponentType<LayoutProps>> = { cover: Cover, point: Point, list: List, grid: Grid, stat: Stat, quote: Quote, figure: Figure, comparison: Comparison, closing: Closing };

// Cover and closing sit on the primary color; content slides on the surface color.
const tone = (inverted: boolean): CSSProperties =>
  (inverted
    ? { "--bg": "var(--primary)", "--fg": "var(--surface)", "--fg-muted": "var(--surface)" }
    : { "--bg": "var(--surface)", "--fg": "var(--text)", "--fg-muted": "var(--muted)" }) as CSSProperties;

export function Slide({ slide, figureUrl, brand, preset, isFirst, isLast }: SlideProps) {
  const { kit } = brand;
  // Scales with width (1080 = 1), capped by height so landscape keeps room for its text.
  const s = Math.min(preset.width, preset.height) / 1080;
  const fonts = useBrandFonts(kit.fonts, brand.fontUrls);
  const figure = slide.layout !== "figure" ? "none" : figureUrl ? "loading" : "missing";
  const fit = useFit({ scale: s, slideHeight: preset.height, ready: fonts.ready, figure });
  const ends = isFirst || isLast;
  const showLogo = !!brand.logoUrl && (kit.placement.logo === "all" || (kit.placement.logo === "cover-closing" && ends));
  // The cover carries the face itself; the footer headshot is for the closing slide, as the kit says.
  const showHeadshot = !!brand.headshotUrl && kit.placement.headshot === "cover-closing" && isLast && slide.layout !== "cover";
  const handle = kit.handles.join("  ·  ");
  const showHandle = !!handle && (kit.placement.handle === "all" || ends);
  const inverted = slide.layout === "cover" || slide.layout === "closing";
  const View = LAYOUT_VIEWS[slide.layout];
  const pad = 88 * s;

  return (
    <FitProvider value={fit}>
      <AbsoluteFill style={{ ...themeVars(kit, fonts), ...tone(inverted), background: "var(--bg)", color: "var(--fg)", padding: pad, display: "flex", flexDirection: "column", gap: 44 * s }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 72 * s, flexShrink: 0 }}>
          {showLogo ? (
            <div style={{ background: "var(--surface)", borderRadius: 16 * s, padding: inverted ? 12 * s : 0, display: "flex" }}>
              <Img src={brand.logoUrl!} style={{ height: 72 * s, width: "auto", objectFit: "contain" }} />
            </div>
          ) : (
            <span />
          )}
          {!inverted ? <span style={{ ...label(s), color: "var(--fg-muted)" }}>{String(slide.n).padStart(2, "0")}</span> : null}
        </div>
        <div style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column" }}>
          <View slots={slide.slots as Record<string, any>} s={s} figureUrl={figureUrl} headshotUrl={slide.layout === "cover" ? brand.headshotUrl : null} landscape={preset.width > preset.height} />
        </div>
        {slide.take ? (
          <div style={{ flex: "0 1 auto", maxHeight: "34%", minHeight: 0, display: "flex", flexDirection: "column", gap: 12 * s, background: "var(--take-bg)", borderLeft: `${10 * s}px solid var(--accent)`, padding: `${28 * s}px ${36 * s}px` }}>
            <div style={{ ...label(s), color: "var(--primary)", flexShrink: 0 }}>My take</div>
            <Text name="take" role="body" text={slide.take} style={{ ...body, color: "var(--text)", flex: "0 1 auto" }} />
          </div>
        ) : null}
        {showHeadshot || showHandle ? (
          <div style={{ display: "flex", alignItems: "center", gap: 24 * s, flexShrink: 0 }}>
            {showHeadshot ? <Img src={brand.headshotUrl!} style={{ width: 96 * s, height: 96 * s, borderRadius: "50%", objectFit: "cover", border: `${4 * s}px solid var(--accent)` }} /> : null}
            {showHandle ? <span style={{ ...body, fontSize: 32 * s, fontWeight: 700 }}>{handle}</span> : null}
          </div>
        ) : null}
      </AbsoluteFill>
    </FitProvider>
  );
}
