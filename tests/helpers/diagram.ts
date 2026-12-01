import type { Claim } from "../../studio/types";

// The post fields a test diagram doesn't care about.
const claim: Claim = { text: "It works.", kind: "fact", passageIds: [], status: "traced", reason: null, keptAt: null };
export const postFields = { hook: "Why it matters.", answer: "It works.", answerClaim: claim, placeAfter: null, narration: { intro: "", steps: [] as string[], outro: "", edited: [] as boolean[], notes: [] as string[] }, voice: null };
