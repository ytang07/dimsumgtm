import type { CSSProperties } from "react";
import { useSlot, type Role } from "./fit";

// A fitted text slot: the outer box is bounded by the layout, the inner div is measured against it.
export function Text(props: { name: string; role: Role; text: string; style?: CSSProperties }) {
  const { ref, style } = useSlot(props.name, props.role);
  return (
    <div ref={ref} style={{ ...props.style, ...style }}>
      <div style={{ whiteSpace: "pre-wrap" }}>{props.text}</div>
    </div>
  );
}
