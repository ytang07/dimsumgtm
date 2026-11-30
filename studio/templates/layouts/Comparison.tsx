import { useContentBox } from "../fit";
import { Reveal } from "../motion";
import { Text } from "../Text";
import { body, column, headline, label } from "../styles";
import type { LayoutProps } from "./types";

function Side({ name, side, s, mark, i }: { name: "left" | "right"; side: { label: string; text: string }; s: number; mark: string; i: number }) {
  return (
    <Reveal i={i} style={{ ...column(20 * s), flex: "1 1 0", borderTop: `${10 * s}px solid ${mark}`, paddingTop: 28 * s }}>
      <div style={{ ...label(s), color: "var(--primary)" }}>{side.label}</div>
      <Text name={`${name}.text`} role="body" text={side.text} style={{ ...body, flex: "1 1 0" }} />
    </Reveal>
  );
}

export function Comparison({ slots, s }: LayoutProps) {
  const content = useContentBox();
  return (
    <div ref={content} style={{ ...column(48 * s), flex: 1 }}>
      <Reveal i={0} style={{ flex: "0 1 auto" }}><Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal>
      <div style={{ display: "flex", gap: 48 * s, flex: "1 1 0", minHeight: 0 }}>
        <Side name="left" side={slots.left} s={s} mark="var(--primary)" i={1} />
        <Side name="right" side={slots.right} s={s} mark="var(--accent)" i={2} />
      </div>
    </div>
  );
}
