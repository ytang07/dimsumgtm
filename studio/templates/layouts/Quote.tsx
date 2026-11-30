import { Text } from "../Text";
import { column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Quote({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(32 * s), flex: 1, justifyContent: "center" }}>
      <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 200 * s, lineHeight: 0.8, height: 110 * s, color: "var(--accent)" }}>{"“"}</div>
      <Text name="quote" role="headline" text={String(slots.quote)} style={{ ...headline, fontWeight: 400, flex: "0 1 auto" }} />
      <Text name="attribution" role="body" text={`— ${slots.attribution}`} style={{ ...muted, flex: "0 1 auto" }} />
    </div>
  );
}
