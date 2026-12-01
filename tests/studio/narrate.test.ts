import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { createModel } from "../../server/providers/registry";
import { createProject, getDiagrams, getProject, saveDiagrams } from "../../studio/create/projects";
import { createSource, storeRead } from "../../studio/library/store";
import { saveBrand } from "../../studio/style/store";
import { diagramTiming } from "../../studio/templates/diagram/timing";
import type { Diagram } from "../../studio/types";
import { NO_VOICE_KEY, VOICE_OFF, voiceDiagrams } from "../../studio/voice/narrate";
import { postFields } from "../helpers/diagram";
import { tempDb } from "../helpers/db";

const step = (caption: string) => ({ nodeIds: [], edgeIds: [], caption, claim: { ...postFields.answerClaim, text: caption } });
const diagram = (n: number): Diagram => ({
  ...postFields, n, title: `D${n}`, sourceImageId: null, nodes: [], edges: [], groups: [], steps: [step("One."), step("Two.")], issues: [],
  narration: { intro: "Why does this matter?", steps: ["First this.", "Then that."], outro: "So that's why.", edited: [false, false, false, false], notes: [] },
});

function setup(key: string | null) {
  const db = tempDb();
  const dir = mkdtempSync(join(tmpdir(), "ah-voice-"));
  const envFile = join(dir, ".env.local");
  writeFileSync(envFile, key ? `ELEVENLABS_API_KEY=${key}\n` : "MODEL=x\n");
  const config = loadConfig({ AGENT_HUB_HOME: dir, AGENT_HUB_ENV_FILE: envFile });
  const model = createModel(db, { name: "M", provider: "anthropic", model: "m" });
  const { source } = createSource(db, "blog", "https://me.example/p");
  storeRead(db, join(dir, "src"), source.id, { kind: "blog", origin: source.origin, title: "P", authors: [], publishedAt: null, paragraphs: [{ section: null, text: "Hello there ".repeat(30) }], images: [] }, true);
  const project = createProject(db, { sourceIds: [source.id], modelId: model.id });
  saveDiagrams(db, project.id, [diagram(1), diagram(2)]);
  const calls: { text: string; voiceId: string; modelId: string; key: string }[] = [];
  const deps = {
    db, config,
    tts: async (text: string, o: { voiceId: string; modelId: string; key: string }) => {
      calls.push({ text, ...o });
      return { mp3: Buffer.from(`mp3:${text}`), seconds: text.length / 10 };
    },
  };
  return { db, deps, calls, project: getProject(db, project.id)! };
}

describe("voicing the narration", () => {
  it("voices every line of every diagram in Yujian's voice, counts the characters, and times nothing it didn't hear", async () => {
    const t = setup("k123");
    expect(await voiceDiagrams(t.deps, t.project)).toBeNull();
    expect(t.calls.map((c) => c.text)).toEqual(["Why does this matter?", "First this.", "Then that.", "So that's why.", "Why does this matter?", "First this.", "Then that.", "So that's why."]);
    expect(t.calls[0]).toMatchObject({ voiceId: "il3tHwOeoPdzf23z9Qxl", modelId: "eleven_v4", key: "k123" });
    const [d1] = getDiagrams(t.db, t.project.id);
    expect(d1.voice).toMatchObject({ voiceId: "il3tHwOeoPdzf23z9Qxl", modelId: "eleven_v4" });
    expect(d1.voice!.segments.map((s) => [s.text, s.seconds])).toEqual([["Why does this matter?", 2.1], ["First this.", 1.1], ["Then that.", 1], ["So that's why.", 1.4]]);
    for (const s of d1.voice!.segments) expect(existsSync(s.file)).toBe(true);
    expect(getProject(t.db, t.project.id)!.voiceChars).toBe(2 * (21 + 11 + 10 + 14));
  });

  it("voices again only the lines that changed, or everything when the voice changes", async () => {
    const t = setup("k");
    await voiceDiagrams(t.deps, t.project);
    t.calls.length = 0;
    await voiceDiagrams(t.deps, t.project);
    expect(t.calls).toEqual([]);
    const ds = getDiagrams(t.db, t.project.id);
    saveDiagrams(t.db, t.project.id, ds.map((d) => (d.n === 2 ? { ...d, narration: { ...d.narration, steps: ["First this, really.", "Then that."] } } : d)));
    await voiceDiagrams(t.deps, t.project, [2]);
    expect(t.calls.map((c) => c.text)).toEqual(["First this, really."]);
    t.calls.length = 0;
    saveBrand(t.db, { settings: { voice: { modelId: "eleven_multilingual_v2" } } });
    await voiceDiagrams(t.deps, t.project, [1]);
    expect(t.calls).toHaveLength(4);
  });

  it("stays silent, and says why, with voicing off or no key", async () => {
    const off = setup("k");
    saveBrand(off.db, { settings: { voice: { enabled: false } } });
    expect(await voiceDiagrams(off.deps, off.project)).toBe(VOICE_OFF);
    expect(off.calls).toEqual([]);
    const nokey = setup(null);
    expect(await voiceDiagrams(nokey.deps, nokey.project)).toBe(NO_VOICE_KEY);
    expect(getDiagrams(nokey.db, nokey.project.id)[0].voice).toBeNull();
  });
});

describe("timing to the voice", () => {
  it("holds the title, each step and the full diagram for as long as the voice speaks", () => {
    const d = diagram(1);
    const silent = diagramTiming([d], { speed: "normal", transition: "none" }, 30, false).diagrams[0];
    const voiced = { ...d, voice: { voiceId: "v", modelId: "m", segments: [5, 1, 9, 6].map((seconds) => ({ text: "x", file: "/f", seconds })) } };
    const t = diagramTiming([voiced], { speed: "normal", transition: "none" }, 30, false).diagrams[0];
    expect(t.title).toBe(Math.round(5.5 * 30));
    expect(t.steps).toEqual([silent.steps[0], Math.round(9.4 * 30)]);
    expect(t.hold).toBe(Math.round(6.5 * 30));
  });
});

describe("voicing: review fixes", () => {
  it("keeps what was voiced when a later line fails, so a retry doesn't pay twice", async () => {
    const t = setup("k");
    let n = 0;
    const ok = t.deps.tts;
    t.deps.tts = async (text, o) => {
      if (++n === 6) throw new Error("ElevenLabs refused the request (429): quota");
      return ok(text, o);
    };
    await expect(voiceDiagrams(t.deps, t.project)).rejects.toThrow(/quota/);
    expect(getProject(t.db, t.project.id)!.voiceChars).toBe(21 + 11 + 10 + 14 + 21);
    t.calls.length = 0;
    t.deps.tts = ok;
    await voiceDiagrams(t.deps, t.project);
    expect(t.calls.map((c) => c.text)).toEqual(["First this.", "Then that.", "So that's why."]);
  });

  it("drops the old voice when voicing is skipped, so no stale audio plays", async () => {
    const t = setup("k");
    await voiceDiagrams(t.deps, t.project);
    saveBrand(t.db, { settings: { voice: { enabled: false } } });
    await voiceDiagrams(t.deps, t.project, [2]);
    const [d1, d2] = getDiagrams(t.db, t.project.id);
    expect(d1.voice).not.toBeNull();
    expect(d2.voice).toBeNull();
  });
});
