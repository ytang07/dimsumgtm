import { Reveal } from "../motion";
import { Text } from "../Text";
import { bar, body, column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Stat({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(32 * s), flex: 1, justifyContent: "center" }}>
      <Reveal i={0} emphasis style={{ flex: "0 1 auto" }}><Text name="value" role="headline" text={String(slots.value)} style={{ ...headline, color: "var(--primary)", flex: "0 1 auto" }} /></Reveal>
      <Reveal i={1} style={{ flexShrink: 0 }}><div style={bar(s)} /></Reveal>
      <Reveal i={2} style={{ flex: "0 1 auto" }}><Text name="label" role="body" text={String(slots.label)} style={{ ...body, fontWeight: 700, flex: "0 1 auto" }} /></Reveal>
      {slots.context ? <Reveal i={3} style={{ flex: "0 1 auto" }}><Text name="context" role="body" text={String(slots.context)} style={{ ...muted, flex: "0 1 auto" }} /></Reveal> : null}
    </div>
  );
}
