import { cancelRender, Img } from "remotion";
import { useFigure } from "../fit";
import { Text } from "../Text";
import { column, headline, muted } from "../styles";
import type { LayoutProps } from "./types";

export function Figure({ slots, s, figureUrl }: LayoutProps) {
  const fit = useFigure();
  return (
    <div style={{ ...column(32 * s), flex: 1 }}>
      {slots.heading ? <Text name="heading" role="headline" text={String(slots.heading)} style={{ ...headline, flex: "0 1 auto" }} /> : null}
      <div style={{ flex: "1 1 0", minHeight: 0, position: "relative" }}>
        {figureUrl ? (
          <Img
            ref={fit.figure}
            src={figureUrl}
            onLoad={fit.figureLoaded}
            onError={() => cancelRender(new Error(`Figure image failed to load: ${figureUrl}`))}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }}
          />
        ) : null}
      </div>
      <Text name="caption" role="body" text={String(slots.caption)} style={{ ...muted, flex: "0 1 auto", maxHeight: "30%" }} />
    </div>
  );
}
