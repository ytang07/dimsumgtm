import { Fragment, type CSSProperties } from "react";
import { AbsoluteFill, Audio, Img, Sequence } from "remotion";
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
import { DeckClosing, DeckCover } from "./DeckParts";
import { DiagramScene, SCENE_TEXT } from "./Diagram";
import { diagramTiming } from "./timing";

export type DiagramVideoProps = {
  // `audio`: a URL per narration line (intro, steps…, outro), or null to stay silent.
  diagrams: { d: Diagram; laid: Laid; note: string | null; audio?: (string | null)[] | null }[];
  brand: SlideProps["brand"];
  preset: { width: number; height: number };
  motion: Motion;
  fps: number;
  outro: boolean;
  // A still instead of playing: diagram `still.index` finished ("final"), or one slide of its post (cover, the end of a step, closing).
  still?: { index: number; part?: "final" | "cover" | "step" | "closing"; step?: number };
  credits?: string | null;
};

export const diagramMetadata = ({ diagrams, motion, fps, outro, preset, still }: DiagramVideoProps) => ({
  width: preset.width,
  height: preset.height,
  fps,
  durationInFrames: still ? 1 : diagramTiming(diagrams.map((x) => x.d), motion, fps, outro).total,
});

// Each narration line starts with its part: the intro with the title card, a step's line with its step, the outro with the hold.
function Narration({ audio, timing }: { audio: (string | null)[]; timing: ReturnType<typeof diagramTiming>["diagrams"][number] }) {
  const starts = [0, ...timing.steps.map((_, i) => timing.title + timing.steps.slice(0, i).reduce((a, b) => a + b, 0)), timing.title + timing.steps.reduce((a, b) => a + b, 0)];
  return (
    <>
      {audio.map((src, i) => (src ? (
        <Sequence key={i} from={starts[i] ?? 0}>
          <Audio src={src} />
        </Sequence>
      ) : null))}
    </>
  );
}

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
export function DiagramVideo({ diagrams, brand, preset, motion, fps, outro, still, credits }: DiagramVideoProps) {
  const fonts = useBrandFonts(brand.kit.fonts, brand.fontUrls);
  const s = Math.min(preset.width, preset.height) / 1080;
  const timing = diagramTiming(diagrams.map((x) => x.d), motion, fps, outro);
  const presentation = motion.transition === "slide" ? slideIn({ direction: "from-right" }) : fade();
  const transition = timing.transition ? <TransitionSeries.Transition presentation={presentation} timing={linearTiming({ durationInFrames: timing.transition })} /> : null;
  const scene = (i: number, at?: number, text = SCENE_TEXT.video) => <DiagramScene {...diagrams[i]} timing={timing.diagrams[i]} motion={motion} s={s} size={preset} at={at} text={text} />;
  // The last frame of step `k`: its boxes are in, it's highlighted, earlier steps are dimmed.
  const endOfStep = (i: number, k: number) => timing.diagrams[i].title + timing.diagrams[i].steps.slice(0, k + 1).reduce((a, b) => a + b, 0) - 1;
  const stillPart = (st: NonNullable<DiagramVideoProps["still"]>) => {
    const x = diagrams[st.index];
    if (st.part === "cover") return <DeckCover d={x.d} brand={brand} s={s} note={x.note} />;
    if (st.part === "closing") return <DeckClosing d={x.d} brand={brand} s={s} credits={credits ?? null} />;
    if (st.part === "step") return scene(st.index, endOfStep(st.index, st.step ?? 0), SCENE_TEXT.slide);
    return scene(st.index, timing.diagrams[st.index].length - 1);
  };

  return (
    <AbsoluteFill style={{ ...themeVars(brand.kit, fonts), background: "var(--surface)" }}>
      {still ? (
        stillPart(still)
      ) : (
        <TransitionSeries>
          {diagrams.map((x, i) => (
            <Fragment key={x.d.n}>
              {i > 0 ? transition : null}
              <TransitionSeries.Sequence durationInFrames={timing.diagrams[i].length}>
                {scene(i)}
                {x.audio ? <Narration audio={x.audio} timing={timing.diagrams[i]} /> : null}
              </TransitionSeries.Sequence>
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
