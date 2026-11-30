import { Reveal } from "../motion";
import { Text } from "../Text";
import { column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Quote({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(32 * s), flex: 1, justifyContent: "center" }}>
      <Reveal i={0} style={{ flexShrink: 0 }}>
        <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 200 * s, lineHeight: 0.8, height: 110 * s, color: "var(--accent)" }}>{"“"}</div>
      </Reveal>
      <Reveal i={1} style={{ flex: "0 1 auto" }}><Text name="quote" role="headline" text={String(slots.quote)} style={{ ...headline, fontWeight: 400, flex: "0 1 auto" }} /></Reveal>
      <Reveal i={2} style={{ flex: "0 1 auto" }}><Text name="attribution" role="body" text={`— ${slots.attribution}`} style={{ ...muted, flex: "0 1 auto" }} /></Reveal>
    </div>
  );
}
