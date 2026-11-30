import { Composition } from "remotion";
import { Deck, deckMetadata, type DeckProps } from "./Deck";
import { Slide, type SlideProps } from "./Slide";
import { DEFAULT_MOTION } from "../style/motion";

// Placeholder props for the Remotion studio; the renderer always passes real ones.
const defaults = {
  slide: { n: 1, layout: "cover", slots: { hook: "Hook" }, take: null },
  figureUrl: null,
  brand: { kit: null, logoUrl: null, headshotUrl: null, fontUrls: {} },
  preset: { width: 1080, height: 1350 },
  isFirst: true,
  isLast: false,
} as unknown as SlideProps;
const deckDefaults: DeckProps = { slides: [defaults], motion: DEFAULT_MOTION, fps: 30 };

export function Root() {
  return (
    <>
      <Composition
        id="Slide"
        component={Slide}
        durationInFrames={1}
        fps={30}
        width={1080}
        height={1350}
        defaultProps={defaults}
        calculateMetadata={({ props }) => ({ width: props.preset.width, height: props.preset.height })}
      />
      <Composition id="Deck" component={Deck} durationInFrames={1} fps={30} width={1080} height={1350} defaultProps={deckDefaults} calculateMetadata={({ props }) => deckMetadata(props)} />
    </>
  );
}
