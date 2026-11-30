import { Fragment, type CSSProperties } from "react";
import { AbsoluteFill, Img } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide as slideIn } from "@remotion/transitions/slide";
import type { Laid } from "../../create/layout";
import type { Motion } from "../../style/motion";
import type { Diagram } from "../../types";
import { useBrandFonts } from "../fonts";
import type { SlideProps } from "../Slide";
import { body, headline } from "../styles";
import { themeVars } from "../theme";
import { DiagramScene } from "./Diagram";
import { diagramTiming } from "./timing";

export type DiagramVideoProps = {
  diagrams: { d: Diagram; laid: Laid; note: string | null }[];
  brand: SlideProps["brand"];
  preset: { width: number; height: number };
  motion: Motion;
  fps: number;
  outro: boolean;
  // Render diagram `still.index` at its finished state (for review and check-in 3) instead of playing.
  still?: { index: number };
};

export const diagramMetadata = ({ diagrams, motion, fps, outro, preset, still }: DiagramVideoProps) => ({
  width: preset.width,
  height: preset.height,
  fps,
  durationInFrames: still ? 1 : diagramTiming(diagrams.map((x) => x.d), motion, fps, outro).total,
});

function Outro({ brand, s }: { brand: SlideProps["brand"]; s: number }) {
  const handle = brand.kit.handles.join("  ·  ");
  return (
    <AbsoluteFill style={{ background: "var(--primary)", alignItems: "center", justifyContent: "center", gap: 36 * s, "--fg": "var(--surface)" } as CSSProperties}>
      {brand.headshotUrl ? <Img src={brand.headshotUrl} style={{ width: 280 * s, height: 280 * s, borderRadius: "50%", objectFit: "cover", border: `${6 * s}px solid var(--accent)` }} /> : null}
      {handle ? <div style={{ ...headline, fontSize: 56 * s }}>{handle}</div> : null}
      {brand.logoUrl ? (
        <div style={{ background: "var(--surface)", borderRadius: 16 * s, padding: 14 * s, display: "flex" }}>
          <Img src={brand.logoUrl} style={{ height: 72 * s, width: "auto", objectFit: "contain" }} />
        </div>
      ) : null}
      {!handle && !brand.headshotUrl && !brand.logoUrl ? <div style={{ ...body, fontSize: 40 * s, color: "var(--surface)" }}>Thanks for watching</div> : null}
    </AbsoluteFill>
  );
}

// The animated-diagram video: each diagram builds up step by step, joined by the style guide's transition, then a short brand outro.
export function DiagramVideo({ diagrams, brand, preset, motion, fps, outro, still }: DiagramVideoProps) {
  const fonts = useBrandFonts(brand.kit.fonts, brand.fontUrls);
  const s = Math.min(preset.width, preset.height) / 1080;
  const timing = diagramTiming(diagrams.map((x) => x.d), motion, fps, outro);
  const presentation = motion.transition === "slide" ? slideIn({ direction: "from-right" }) : fade();
  const transition = timing.transition ? <TransitionSeries.Transition presentation={presentation} timing={linearTiming({ durationInFrames: timing.transition })} /> : null;
  const scene = (i: number, at?: number) => <DiagramScene {...diagrams[i]} timing={timing.diagrams[i]} motion={motion} s={s} size={preset} at={at} />;

  return (
    <AbsoluteFill style={{ ...themeVars(brand.kit, fonts), background: "var(--surface)" }}>
      {still ? (
        scene(still.index, timing.diagrams[still.index].length - 1)
      ) : (
        <TransitionSeries>
          {diagrams.map((x, i) => (
            <Fragment key={x.d.n}>
              {i > 0 ? transition : null}
              <TransitionSeries.Sequence durationInFrames={timing.diagrams[i].length}>{scene(i)}</TransitionSeries.Sequence>
            </Fragment>
          ))}
          {outro ? (
            <>
              {transition}
              <TransitionSeries.Sequence durationInFrames={timing.outro}>
                <Outro brand={brand} s={s} />
              </TransitionSeries.Sequence>
            </>
          ) : null}
        </TransitionSeries>
      )}
    </AbsoluteFill>
  );
}
