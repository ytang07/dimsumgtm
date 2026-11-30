import { cancelRender, Img } from "remotion";
import { useFigure } from "../fit";
import { Reveal } from "../motion";
import { Text } from "../Text";
import { column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Figure({ slots, s, figureUrl }: LayoutProps) {
  const fit = useFigure();
  return (
    <div style={{ ...column(32 * s), flex: 1 }}>
      {slots.heading ? <Reveal i={0} style={{ flex: "0 1 auto" }}><Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} /></Reveal> : null}
      <Reveal i={1} style={{ flex: "1 1 0", position: "relative" }}>
        {figureUrl ? (
          <Img
            ref={fit.figure}
            src={figureUrl}
            onLoad={fit.figureLoaded}
            onError={() => cancelRender(new Error(`Figure image failed to load: ${figureUrl}`))}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }}
          />
        ) : null}
      </Reveal>
      <Reveal i={2} style={{ flex: "0 1 auto", maxHeight: "30%" }}><Text name="caption" role="body" text={String(slots.caption)} style={{ ...muted, flex: "0 1 auto" }} /></Reveal>
    </div>
  );
}
