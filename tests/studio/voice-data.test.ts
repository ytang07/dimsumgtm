import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../../server/db/client";
import { MIGRATIONS } from "../../server/db/schema";
import { getDiagrams, getOutputs, getProject } from "../../studio/create/projects";
import { getBrand, saveBrand, SettingsPatch } from "../../studio/style/store";
import { elevenLabsKey, tts } from "../../studio/voice/elevenlabs";

afterEach(() => vi.unstubAllGlobals());

describe("ElevenLabs", () => {
  it("voices text with timestamps and reports the spoken length", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ audio_base64: Buffer.from("ID3audio").toString("base64"), alignment: { characters: ["H", "i"], character_start_times_seconds: [0, 0.4], character_end_times_seconds: [0.4, 1.25] } }), { status: 200, headers: { "x-character-count": "2" } });
    });
    const r = await tts("Hi", { voiceId: "voice123", modelId: "eleven_v4", key: "k" });
    expect(r).toEqual({ mp3: Buffer.from("ID3audio"), seconds: 1.25 });
    expect(calls[0].url).toBe("https://api.elevenlabs.io/v1/text-to-speech/voice123/with-timestamps?output_format=mp3_44100_128");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>)["xi-api-key"]).toBe("k");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ text: "Hi", model_id: "eleven_v4" });
  });

  it("says plainly when ElevenLabs refuses", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ detail: { message: "Invalid API key" } }), { status: 401 }));
    await expect(tts("Hi", { voiceId: "v", modelId: "m", key: "bad" })).rejects.toThrow("ElevenLabs refused the request (401): Invalid API key");
  });

  it("finds the key in .env.local, then the project's .env", () => {
    const dir = mkdtempSync(join(tmpdir(), "el-"));
    const local = join(dir, ".env.local");
    writeFileSync(join(dir, ".env"), "ELEVENLABS_API_KEY=from-env\n");
    expect(elevenLabsKey(local)).toBe("from-env");
    writeFileSync(local, "MODEL=x\nELEVENLABS_API_KEY=from-local\n");
    expect(elevenLabsKey(local)).toBe("from-local");
    expect(elevenLabsKey(join(mkdtempSync(join(tmpdir(), "el-")), ".env.local"))).toBeNull();
  });
});

describe("voice settings and data", () => {
  it("defaults to Yujian's clone and the v4 model, and validates patches", () => {
    const db = openDb(join(mkdtempSync(join(tmpdir(), "ah-")), "d.db"));
    expect(getBrand(db).settings.voice).toEqual({ voiceId: "il3tHwOeoPdzf23z9Qxl", modelId: "eleven_v4", enabled: true });
    saveBrand(db, { settings: { voice: { enabled: false } } });
    expect(getBrand(db).settings.voice).toMatchObject({ voiceId: "il3tHwOeoPdzf23z9Qxl", enabled: false });
    expect(SettingsPatch.safeParse({ voice: { voiceId: "" } }).success).toBe(false);
  });

  it("migrates: narration MP3 outputs, a voiced-characters count, and empty narration on older diagrams", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-v-")), "data.db");
    const old = new Database(path);
    const prev = MIGRATIONS.length - 1;
    for (let i = 0; i < prev; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${prev}`);
    old.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('p', 1, '[]', 'review', 1, 1)").run();
    const claim = { text: "c", kind: "fact", passageIds: [], status: "traced", reason: null, keptAt: null };
    old.prepare("insert into studio_diagrams (project_id, n, spec, issues) values (1, 1, ?, '[]')").run(JSON.stringify({ title: "L", sourceImageId: null, nodes: [], edges: [], groups: [], steps: [{ nodeIds: [], edgeIds: [], caption: "c", claim }] }));
    old.close();
    const db = openDb(path);
    db.prepare("insert into studio_outputs (project_id, preset, kind, format, diagram_n, path, created_at) values (1, 'carousel-4x5', 'mp3', 'diagram', 1, '/n.mp3', 1)").run();
    expect(getOutputs(db, 1)[0]).toMatchObject({ kind: "mp3", diagramN: 1 });
    expect(getProject(db, 1)!.voiceChars).toBe(0);
    expect(getDiagrams(db, 1)[0]).toMatchObject({ narration: { intro: "", steps: [""], outro: "", edited: [false, false, false], notes: [] }, voice: null });
  });
});
