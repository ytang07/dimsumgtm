import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Point({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1 }}>
      <Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} />
      <div style={bar(s)} />
      <Text name="body" role="body" text={String(slots.body)} style={{ ...body, flex: "1 1 0" }} />
    </div>
  );
}
