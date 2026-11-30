import { Img } from "remotion";
import { Reveal } from "../motion";
import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

// The cover leads with Yujian's face: a circle 38% of the slide's shorter side, above the hook (beside it on landscape).
export function Cover({ slots, s, headshotUrl, landscape }: LayoutProps) {
  const size = 0.38 * 1080 * s;
  const face = headshotUrl ? (
    <Reveal i={0} style={{ flexShrink: 0 }}>
      <Img src={headshotUrl} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", border: `${6 * s}px solid var(--accent)`, display: "block" }} />
    </Reveal>
  ) : null;
  const words = (
    <div style={{ ...column(40 * s), flex: landscape && face ? "1 1 0" : "0 1 auto", justifyContent: "center" }}>
      <Reveal i={1} style={{ flexShrink: 0 }}><div style={bar(s)} /></Reveal>
      <Reveal i={2} style={{ flex: "0 1 auto" }}><Text name="hook" role="headline" text={String(slots.hook)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      {slots.subhook ? <Reveal i={3} style={{ flex: "0 1 auto" }}><Text name="subhook" role="body" text={String(slots.subhook)} style={{ ...body, flex: "0 1 auto", opacity: 0.9 }} /></Reveal> : null}
    </div>
  );
  return landscape && face ? (
    <div style={{ display: "flex", gap: 64 * s, flex: 1, alignItems: "center", minHeight: 0 }}>
      {face}
      {words}
    </div>
  ) : (
    <div style={{ ...column(48 * s), flex: 1, justifyContent: "center" }}>
      {face}
      {words}
    </div>
  );
}
