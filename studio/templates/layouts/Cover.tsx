import { Text } from "../Text";
import { bar, body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function Cover({ slots, s }: LayoutProps) {
  return (
    <div style={{ ...column(40 * s), flex: 1, justifyContent: "center" }}>
      <div style={bar(s)} />
      <Text name="hook" role="headline" text={String(slots.hook)} style={{ ...headline, flex: "0 1 auto" }} />
      {slots.subhook ? <Text name="subhook" role="body" text={String(slots.subhook)} style={{ ...body, flex: "0 1 auto", opacity: 0.9 }} /> : null}
    </div>
  );
}
