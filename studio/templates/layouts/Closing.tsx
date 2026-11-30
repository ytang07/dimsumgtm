import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Closing({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1, justifyContent: "center" }}>
      <div style={bar(s)} />
      <Text name="cta" role="headline" text={String(slots.cta)} style={{ ...headline, flex: "0 1 auto" }} />
      {slots.credits ? <Text name="credits" role="body" text={String(slots.credits)} style={{ ...body, flex: "0 1 auto", opacity: 0.85 }} /> : null}
    </div>
  );
}
