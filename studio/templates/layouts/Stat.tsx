import { Text } from "../Text";
import { bar, body, column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Stat({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(32 * s), flex: 1, justifyContent: "center" }}>
      <Text name="value" role="headline" text={String(slots.value)} style={{ ...headline, color: "var(--primary)", flex: "0 1 auto" }} />
      <div style={bar(s)} />
      <Text name="label" role="body" text={String(slots.label)} style={{ ...body, fontWeight: 700, flex: "0 1 auto" }} />
      {slots.context ? <Text name="context" role="body" text={String(slots.context)} style={{ ...muted, flex: "0 1 auto" }} /> : null}
    </div>
  );
}
