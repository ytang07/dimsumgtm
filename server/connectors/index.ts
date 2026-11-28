import type { Connector } from "./define";
import { instagram } from "./instagram";
import { linkedin } from "./linkedin";
import { rednote } from "./rednote";
import { tiktok } from "./tiktok";
import { x } from "./x";

export const builtinConnectors: Connector[] = [instagram, tiktok, rednote, linkedin, x];
