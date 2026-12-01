import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "dotenv";

const API = "https://api.elevenlabs.io/v1";
const FORMAT = "mp3_44100_128";

export type TtsOptions = { voiceId: string; modelId: string; key: string };
export type TtsResult = { mp3: Buffer; seconds: number };
export type TtsFn = (text: string, opts: TtsOptions) => Promise<TtsResult>;

/**
 * The ElevenLabs key: `.env.local` (Agent Hub's env file) first, then the `.env` beside it, which `elevenlabs onboard` writes.
 * Re-read on every call, so a key added while the app runs is picked up. Never logged.
 */
export function elevenLabsKey(envFile: string): string | null {
  for (const file of [envFile, join(dirname(envFile), ".env")]) {
    try {
      const key = parse(readFileSync(file)).ELEVENLABS_API_KEY;
      if (key) return key;
    } catch {
      // no such file: try the next
    }
  }
  return null;
}

/** Speaks `text` in the voice and returns the MP3 and how long the speech runs (from ElevenLabs' character timings). */
export const tts: TtsFn = async (text, { voiceId, modelId, key }) => {
  const res = await fetch(`${API}/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${FORMAT}`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ text, model_id: modelId }),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    const why = body?.detail?.message ?? body?.detail?.status ?? (typeof body?.detail === "string" ? body.detail : null) ?? res.statusText;
    throw new Error(`ElevenLabs refused the request (${res.status}): ${why}`);
  }
  const ends: number[] = body?.alignment?.character_end_times_seconds ?? [];
  if (!body?.audio_base64) throw new Error("ElevenLabs sent no audio.");
  return { mp3: Buffer.from(body.audio_base64, "base64"), seconds: ends.length ? ends[ends.length - 1] : 0 };
};
