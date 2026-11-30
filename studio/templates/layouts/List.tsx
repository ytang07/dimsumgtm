import { useSlot } from "../fit";
import { Reveal } from "../motion";
import { Text } from "../Text";
import { body, column, headline } from "../styles";
import type { LayoutProps } from "./types";

export function List({ slots, s }: LayoutProps) {
  const items = (slots.items as string[]) ?? [];
  const { ref, style } = useSlot("items", "body");
  return (
    <div style={{ ...column(48 * s), flex: 1 }}>
      <Reveal i={0} style={{ flex: "0 1 auto" }}><Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      <div ref={ref} style={{ ...body, flex: "1 1 0", ...style }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.8em" }}>
          {items.map((item, i) => (
            <Reveal key={i} i={i + 1}>
              <div style={{ display: "flex", gap: "0.6em", alignItems: "baseline" }}>
                <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: "var(--primary)", minWidth: "1.4em" }}>{i + 1}</span>
                <span style={{ whiteSpace: "pre-wrap" }}>{item}</span>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </div>
  );
}
