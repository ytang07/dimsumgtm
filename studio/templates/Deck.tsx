import { Fragment } from "react";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide as slideIn } from "@remotion/transitions/slide";
import type { Motion } from "../style/motion";
import { MotionProvider } from "./motion";
import { Slide, type SlideProps } from "./Slide";
import { deckTiming } from "./timing";

export type DeckProps = { slides: SlideProps[]; motion: Motion; fps: number };

export const deckMetadata = ({ slides, motion, fps }: DeckProps) => ({
  width: slides[0]?.preset.width ?? 1080,
  height: slides[0]?.preset.height ?? 1350,
  fps,
  durationInFrames: deckTiming(slides.map((s) => s.slide), motion, fps).total,
});

// Every slide in order, each entering with the style guide's motion, joined by its transition.
export function Deck({ slides, motion, fps }: DeckProps) {
  const { slideFrames, transitionFrames } = deckTiming(slides.map((s) => s.slide), motion, fps);
  const presentation = motion.transition === "slide" ? slideIn({ direction: "from-right" }) : fade();
  return (
    <MotionProvider value={motion}>
      <TransitionSeries>
        {slides.map((props, i) => (
          <Fragment key={props.slide.n}>
            {i > 0 && transitionFrames > 0 ? <TransitionSeries.Transition presentation={presentation} timing={linearTiming({ durationInFrames: transitionFrames })} /> : null}
            <TransitionSeries.Sequence durationInFrames={slideFrames[i]}>
              <Slide {...props} />
            </TransitionSeries.Sequence>
          </Fragment>
        ))}
      </TransitionSeries>
    </MotionProvider>
  );
}
