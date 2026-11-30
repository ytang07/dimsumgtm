import { Text } from "../Text";
import { body, column, headline, label } from "../styles";
import type { LayoutProps } from "./types";

// Four points as a 2×2 grid: two rows of two cells, each a label over its text.
export function Grid({ slots, s }: LayoutProps) {
  const cells = (slots.cells as { label: string; text: string }[]) ?? [];
  const rows = [cells.slice(0, 2), cells.slice(2, 4)];
  return (
    <div style={{ ...column(40 * s), flex: 1 }}>
      <Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} />
      <div style={{ ...column(32 * s), flex: "1 1 0" }}>
        {rows.map((row, r) => (
          <div key={r} style={{ display: "flex", gap: 32 * s, flex: "1 1 0", minHeight: 0 }}>
            {row.map((c, i) => (
              <div key={i} style={{ ...column(14 * s), flex: "1 1 0", borderTop: `${8 * s}px solid ${(r * 2 + i) % 2 ? "var(--accent)" : "var(--primary)"}`, paddingTop: 20 * s }}>
                <div style={{ ...label(s), color: "var(--primary)", flexShrink: 0 }}>{c.label}</div>
                <Text name={`cells.${r * 2 + i}`} role="body" text={c.text} style={{ ...body, flex: "1 1 0" }} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
