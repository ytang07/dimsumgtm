import { Reveal } from "../motion";
import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Point({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1 }}>
      <Reveal i={0} style={{ flex: "0 1 auto" }}><Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      <Reveal i={1} style={{ flexShrink: 0 }}><div style={bar(s)} /></Reveal>
      <Reveal i={2} style={{ flex: "1 1 0" }}><Text name="body" role="body" text={String(slots.body)} style={{ ...body, flex: "1 1 0" }} /></Reveal>
    </div>
  );
}
