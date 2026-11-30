import type { CSSProperties } from "react";
import { AbsoluteFill, Img } from "remotion";
import type { Diagram } from "../../types";
import type { SlideProps } from "../Slide";
import { body, headline, label, muted } from "../styles";

const inverted = { "--fg": "var(--surface)", "--fg-muted": "var(--surface)" } as CSSProperties;

// A diagram post's cover: Yujian's face, the diagram's name, and why it matters.
export function DeckCover({ d, brand, s, note }: { d: Diagram; brand: SlideProps["brand"]; s: number; note: string | null }) {
  const handle = brand.kit.handles.join("  ·  ");
  const size = 0.34 * 1080 * s;
  return (
    <AbsoluteFill style={{ ...inverted, background: "var(--primary)", color: "var(--fg)", padding: 88 * s, display: "flex", flexDirection: "column", justifyContent: "center", gap: 40 * s }}>
      {brand.headshotUrl ? <Img src={brand.headshotUrl} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", border: `${6 * s}px solid var(--accent)`, flexShrink: 0 }} /> : null}
      <div style={{ width: 120 * s, height: 12 * s, borderRadius: 6 * s, background: "var(--accent)", flexShrink: 0 }} />
      <div style={{ ...label(s), color: "var(--accent)" }}>{d.title}</div>
      <div style={{ ...headline, fontSize: 72 * s }}>{d.hook}</div>
      {note ? <div style={{ ...body, fontSize: 30 * s, color: "var(--surface)", opacity: 0.85 }}>{note}</div> : null}
      {handle ? <div style={{ ...body, fontSize: 32 * s, fontWeight: 700, color: "var(--surface)", marginTop: "auto" }}>{handle}</div> : null}
    </AbsoluteFill>
  );
}

// A diagram post's closing: the answer, then the handle, logo and credits.
export function DeckClosing({ d, brand, s, credits }: { d: Diagram; brand: SlideProps["brand"]; s: number; credits: string | null }) {
  const handle = brand.kit.handles.join("  ·  ");
  return (
    <AbsoluteFill style={{ ...inverted, background: "var(--primary)", color: "var(--fg)", padding: 88 * s, display: "flex", flexDirection: "column", justifyContent: "center", gap: 36 * s }}>
      <div style={{ width: 120 * s, height: 12 * s, borderRadius: 6 * s, background: "var(--accent)" }} />
      <div style={{ ...label(s), color: "var(--accent)" }}>The answer</div>
      <div style={{ ...headline, fontSize: 60 * s }}>{d.answer}</div>
      <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 24 * s }}>
        {brand.headshotUrl ? <Img src={brand.headshotUrl} style={{ width: 96 * s, height: 96 * s, borderRadius: "50%", objectFit: "cover", border: `${4 * s}px solid var(--accent)` }} /> : null}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 * s, flex: 1 }}>
          {handle ? <span style={{ ...body, fontSize: 32 * s, fontWeight: 700, color: "var(--surface)" }}>{handle}</span> : null}
          {credits ? <span style={{ ...muted, fontSize: 22 * s, color: "var(--surface)", opacity: 0.85 }}>{credits}</span> : null}
        </div>
        {brand.logoUrl ? (
          <div style={{ background: "var(--surface)", borderRadius: 14 * s, padding: 10 * s, display: "flex" }}>
            <Img src={brand.logoUrl} style={{ height: 60 * s, width: "auto", objectFit: "contain" }} />
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
}
