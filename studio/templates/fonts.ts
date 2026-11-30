import { useEffect, useState } from "react";
import { cancelRender, continueRender, delayRender } from "remotion";
import * as DMSerifDisplay from "@remotion/google-fonts/DMSerifDisplay";
import * as Inter from "@remotion/google-fonts/Inter";
import * as Poppins from "@remotion/google-fonts/Poppins";
import * as SourceSerif4 from "@remotion/google-fonts/SourceSerif4";
import * as SpaceGrotesk from "@remotion/google-fonts/SpaceGrotesk";
import type { BrandKit, FontChoice } from "../style/store";

// Each family types loadFont with its own weights; one loose shape lets them share a table.
type GoogleFont = {
  getInfo: () => { fonts: Record<string, Record<string, unknown>> };
  loadFont: (style: "normal", options: { weights: string[]; subsets: string[] }) => { waitUntilDone: () => Promise<unknown> };
};
const BUILTIN = {
  Inter,
  Poppins,
  "Space Grotesk": SpaceGrotesk,
  "DM Serif Display": DMSerifDisplay,
  "Source Serif 4": SourceSerif4,
} as unknown as Record<string, GoogleFont>;

function loadBuiltin(name: string): Promise<unknown> {
  const font = BUILTIN[name];
  if (!font) return Promise.reject(new Error(`Unknown built-in font "${name}"`));
  // Only 400 and 700, latin: some families (DM Serif Display) have no 700.
  const weights = ["400", "700"].filter((w) => w in font.getInfo().fonts.normal);
  return font.loadFont("normal", { weights, subsets: ["latin"] }).waitUntilDone();
}

async function loadUploaded(family: string, url: string): Promise<void> {
  const face = await new FontFace(family, `url("${url}")`).load();
  document.fonts.add(face);
}

const familyOf = (choice: FontChoice, uploaded: string) => ("builtin" in choice ? choice.builtin : uploaded);

// Loads the kit's heading and body fonts; holds the render until both are in.
export function useBrandFonts(fonts: BrandKit["fonts"], urls: { heading?: string; body?: string }): { heading: string; body: string; ready: boolean } {
  const heading = familyOf(fonts.heading, "StudioHeading");
  const body = familyOf(fonts.body, "StudioBody");
  const [handle] = useState(() => delayRender("Loading brand fonts"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const load = (role: "heading" | "body", family: string) => {
      const choice = fonts[role];
      if ("builtin" in choice) return loadBuiltin(choice.builtin);
      const url = urls[role];
      return url ? loadUploaded(family, url) : Promise.reject(new Error(`No file for the uploaded ${role} font`));
    };
    Promise.all([load("heading", heading), load("body", body)])
      .then(() => document.fonts.ready)
      .then(() => {
        setReady(true);
        continueRender(handle);
      })
      .catch((err: Error) => cancelRender(new Error(`A brand font failed to load: ${err.message}`)));
  }, []);
  return { heading, body, ready };
}
