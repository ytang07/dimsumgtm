import { Composition } from "remotion";
import { OnePager, type OnePagerProps } from "./OnePager";
import { DiagramVideo, diagramMetadata, type DiagramVideoProps } from "./diagram/DiagramVideo";
import { DEFAULT_MOTION } from "../style/motion";
import { Slide, type SlideProps } from "./Slide";

// Placeholder props for the Remotion studio; the renderer always passes real ones.
const defaults = {
  slide: { n: 1, layout: "cover", slots: { hook: "Hook" }, take: null },
  figureUrl: null,
  brand: { kit: null, logoUrl: null, headshotUrl: null, fontUrls: {} },
  preset: { width: 1080, height: 1350 },
  isFirst: true,
  isLast: false,
} as unknown as SlideProps;

const pagerDefaults = { info: { title: "Title", subtitle: null, points: [], stat: null, take: null, credits: null }, brand: defaults.brand, preset: defaults.preset } as unknown as OnePagerProps;

const videoDefaults = { diagrams: [], brand: defaults.brand, preset: defaults.preset, motion: DEFAULT_MOTION, fps: 30, outro: false } as unknown as DiagramVideoProps;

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
    <Composition
      id="OnePager"
      component={OnePager}
      durationInFrames={1}
      fps={30}
      width={1080}
      height={1350}
      defaultProps={pagerDefaults}
      calculateMetadata={({ props }) => ({ width: props.preset.width, height: props.preset.height })}
    />
    <Composition id="DiagramVideo" component={DiagramVideo} durationInFrames={1} fps={30} width={1080} height={1350} defaultProps={videoDefaults} calculateMetadata={({ props }) => diagramMetadata(props)} />
    </>
  );
}
