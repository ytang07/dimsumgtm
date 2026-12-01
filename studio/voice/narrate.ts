import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { StudioDeps } from "../library/add";
import { studioPaths } from "../paths";
import { getBrand } from "../style/store";
import type { Diagram, DiagramVoice, Project, VoiceSegment } from "../types";
import { addVoiceChars, getDiagrams, saveDiagrams } from "../create/projects";
import { elevenLabsKey, tts } from "./elevenlabs";

// Report-only notes: the videos are made silent, and check-in 3 says why.
export const VOICE_SKIPPED = "Voiceover skipped: ";
export const VOICE_OFF = `${VOICE_SKIPPED}voicing is off in the style guide`;
export const NO_VOICE_KEY = `${VOICE_SKIPPED}no ElevenLabs key (ELEVENLABS_API_KEY in .env.local)`;

const voiceDir = (deps: StudioDeps, projectId: number) => join(studioPaths(deps.config.studioDir).projects, String(projectId), "voice");
export const lines = (d: Diagram): string[] => [d.narration.intro, ...d.narration.steps, d.narration.outro];

/**
 * Voices the narration of diagrams `ns` (all by default) in the style guide's voice: each line separately, so its length is known.
 * A line is voiced again only when its words, the voice or the model changed. Returns why it stayed silent, or null.
 */
export async function voiceDiagrams(deps: StudioDeps, project: Project, ns?: number[]): Promise<string | null> {
  const { db } = deps;
  const voice = getBrand(db).settings.voice;
  if (!voice.enabled) return VOICE_OFF;
  const key = elevenLabsKey(deps.config.envFile);
  if (!key) return NO_VOICE_KEY;
  const speak = deps.tts ?? tts;
  const dir = voiceDir(deps, project.id);
  mkdirSync(dir, { recursive: true });
  const all = getDiagrams(db, project.id);
  let chars = 0;
  const next: Diagram[] = [];
  for (const d of all) {
    if (ns && !ns.includes(d.n)) {
      next.push(d);
      continue;
    }
    const same = d.voice && d.voice.voiceId === voice.voiceId && d.voice.modelId === voice.modelId ? d.voice : null;
    const segments: VoiceSegment[] = [];
    for (const [i, text] of lines(d).entries()) {
      const before = same?.segments[i];
      if (before && before.text === text && (!text || existsSync(before.file))) {
        segments.push(before);
        continue;
      }
      if (!text.trim()) {
        segments.push({ text, file: "", seconds: 0 });
        continue;
      }
      const r = await speak(text, { voiceId: voice.voiceId, modelId: voice.modelId, key });
      const hash = createHash("sha256").update(`${voice.voiceId}|${voice.modelId}|${text}`).digest("hex").slice(0, 12);
      const file = join(dir, `d${d.n}-${i}-${hash}.mp3`);
      writeFileSync(file, r.mp3);
      chars += text.length;
      segments.push({ text, file, seconds: r.seconds });
    }
    const v: DiagramVoice = { voiceId: voice.voiceId, modelId: voice.modelId, segments };
    next.push({ ...d, voice: v });
  }
  saveDiagrams(db, project.id, next);
  if (chars) addVoiceChars(db, project.id, chars);
  // Lines no diagram uses any more go.
  const used = new Set(next.flatMap((d) => d.voice?.segments.map((s) => s.file) ?? []));
  for (const f of readdirSync(dir)) if (!used.has(join(dir, f))) rmSync(join(dir, f), { force: true });
  return null;
}
