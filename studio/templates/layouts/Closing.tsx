import { Reveal } from "../motion";
import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Closing({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1, justifyContent: "center" }}>
      <Reveal i={0} style={{ flexShrink: 0 }}><div style={bar(s)} /></Reveal>
      <Reveal i={1} style={{ flex: "0 1 auto" }}><Text name="cta" role="headline" text={String(slots.cta)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      {slots.credits ? <Reveal i={2} style={{ flex: "0 1 auto" }}><Text name="credits" role="body" text={String(slots.credits)} style={{ ...body, flex: "0 1 auto", opacity: 0.85 }} /></Reveal> : null}
    </div>
  );
}
