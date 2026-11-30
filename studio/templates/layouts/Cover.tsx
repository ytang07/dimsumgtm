import { Reveal } from "../motion";
import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Cover({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1, justifyContent: "center" }}>
      <Reveal i={0} style={{ flexShrink: 0 }}><div style={bar(s)} /></Reveal>
      <Reveal i={1} style={{ flex: "0 1 auto" }}><Text name="hook" role="headline" text={String(slots.hook)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      {slots.subhook ? <Reveal i={2} style={{ flex: "0 1 auto" }}><Text name="subhook" role="body" text={String(slots.subhook)} style={{ ...body, flex: "0 1 auto", opacity: 0.9 }} /></Reveal> : null}
    </div>
  );
}
