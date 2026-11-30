import type { CSSProperties } from "react";
import { AbsoluteFill, Img } from "remotion";
import type { Infographic } from "../types";
import { FitProvider, useContentBox, useFit } from "./fit";
import { useBrandFonts } from "./fonts";
import type { SlideProps } from "./Slide";
import { Text } from "./Text";
import { body, column, headline, label, muted } from "./styles";
import { themeVars } from "./theme";

export type OnePagerProps = { info: Pick<Infographic, "title" | "subtitle" | "points" | "stat" | "take" | "credits">; brand: SlideProps["brand"]; preset: { width: number; height: number } };

// The points block: 3 in one column, or 4 as a 2×2 grid. Its natural height against the space it has is the take rule's measure.
function Points({ points, s }: { points: OnePagerProps["info"]["points"]; s: number }) {
  const content = useContentBox();
  const cell = (p: OnePagerProps["info"]["points"][number], i: number, style: CSSProperties) => (
    <div key={i} style={{ ...column(12 * s), ...style }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16 * s, flexShrink: 0 }}>
        <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 30 * s, width: 52 * s, height: 52 * s, borderRadius: "50%", background: "var(--accent)", color: "var(--text)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{i + 1}</span>
        <span style={{ ...label(s), color: "var(--primary)" }}>{p.label}</span>
      </div>
      <Text name={`points.${i}`} role="body" text={p.text} style={{ ...body, flex: "1 1 0" }} />
    </div>
  );
  if (points.length === 4) {
    return (
      <div ref={content} style={{ ...column(36 * s), flex: 1 }}>
        {[0, 2].map((r) => (
          <div key={r} style={{ display: "flex", gap: 36 * s, flex: "1 1 0", minHeight: 0 }}>
            {points.slice(r, r + 2).map((p, j) => cell(p, r + j, { flex: "1 1 0" }))}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div ref={content} style={{ ...column(32 * s), flex: 1 }}>
      {points.map((p, i) => cell(p, i, { flex: "1 1 0", borderTop: i ? `${2 * s}px solid var(--rule)` : undefined, paddingTop: i ? 24 * s : 0 }))}
    </div>
  );
}

// One page that sums up the carousel: a title band, the points, an optional stat and take, and a footer with Yujian's face and handle.
export function OnePager({ info, brand, preset }: OnePagerProps) {
  const { kit } = brand;
  const s = Math.min(preset.width, preset.height) / 1080;
  const fonts = useBrandFonts(kit.fonts, brand.fontUrls);
  const fit = useFit({ scale: s, slideHeight: preset.height, ready: fonts.ready, figure: "none" });
  const pad = 72 * s;
  const handle = kit.handles.join("  ·  ");
  const inverted: CSSProperties = { "--fg": "var(--surface)", "--fg-muted": "var(--surface)" } as CSSProperties;
  const plain: CSSProperties = { "--fg": "var(--text)", "--fg-muted": "var(--muted)" } as CSSProperties;

  return (
    <FitProvider value={fit}>
      <AbsoluteFill style={{ ...themeVars(kit, fonts), ...plain, background: "var(--surface)", color: "var(--fg)", display: "flex", flexDirection: "column" }}>
        <div style={{ ...inverted, background: "var(--primary)", color: "var(--fg)", padding: `${pad}px ${pad}px ${56 * s}px`, ...column(20 * s), flexShrink: 0, maxHeight: "34%" }}>
          {brand.logoUrl ? (
            <div style={{ alignSelf: "flex-start", background: "var(--surface)", borderRadius: 14 * s, padding: 10 * s, display: "flex", flexShrink: 0 }}>
              <Img src={brand.logoUrl} style={{ height: 56 * s, width: "auto", objectFit: "contain" }} />
            </div>
          ) : null}
          <div style={{ width: 120 * s, height: 12 * s, borderRadius: 6 * s, background: "var(--accent)", flexShrink: 0 }} />
          <Text name="title" role="headline" text={info.title} style={{ ...headline, flex: "0 1 auto" }} />
          {info.subtitle ? <Text name="subtitle" role="body" text={info.subtitle} style={{ ...body, flex: "0 1 auto", opacity: 0.9 }} /> : null}
        </div>

        <div style={{ ...column(32 * s), flex: "1 1 0", padding: `${48 * s}px ${pad}px ${32 * s}px` }}>
          <div style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column" }}>
            <Points points={info.points} s={s} />
          </div>
          {info.stat ? (
            <div style={{ display: "flex", alignItems: "center", gap: 28 * s, background: "var(--take-bg)", borderRadius: 16 * s, padding: `${24 * s}px ${32 * s}px`, flexShrink: 0 }}>
              <Text name="stat.value" role="headline" text={info.stat.value} style={{ ...headline, color: "var(--primary)", flex: "0 0 auto" }} />
              <Text name="stat.label" role="body" text={info.stat.label} style={{ ...body, fontWeight: 700, flex: "1 1 0" }} />
            </div>
          ) : null}
          {info.take ? (
            <div style={{ flex: "0 1 auto", maxHeight: "30%", minHeight: 0, display: "flex", flexDirection: "column", gap: 12 * s, background: "var(--take-bg)", borderLeft: `${10 * s}px solid var(--accent)`, padding: `${24 * s}px ${32 * s}px` }}>
              <div style={{ ...label(s), color: "var(--primary)", flexShrink: 0 }}>My take</div>
              <Text name="take" role="body" text={info.take} style={{ ...body, flex: "0 1 auto" }} />
            </div>
          ) : null}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 20 * s, padding: `${24 * s}px ${pad}px ${pad * 0.8}px`, borderTop: `${2 * s}px solid var(--rule)`, flexShrink: 0 }}>
          {brand.headshotUrl ? <Img src={brand.headshotUrl} style={{ width: 72 * s, height: 72 * s, borderRadius: "50%", objectFit: "cover", border: `${3 * s}px solid var(--accent)` }} /> : null}
          <div style={{ ...column(4 * s), flex: 1 }}>
            {handle ? <span style={{ ...body, fontSize: 28 * s, fontWeight: 700 }}>{handle}</span> : null}
            {info.credits ? <span style={{ ...muted, fontSize: 20 * s, lineHeight: 1.3 }}>{info.credits}</span> : null}
          </div>
        </div>
      </AbsoluteFill>
    </FitProvider>
  );
}
