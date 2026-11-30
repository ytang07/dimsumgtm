import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, envSecrets, DEFAULT_SETTINGS } from "../server/config";

const tmp = () => mkdtempSync(join(tmpdir(), "ah-"));

describe("loadConfig", () => {
  it("uses AGENT_HUB_HOME", () => {
    const home = tmp();
    const c = loadConfig({ AGENT_HUB_HOME: home });
    expect(c.dbPath).toBe(join(home, "data.db"));
    expect(c.host).toBe("127.0.0.1");
    expect(existsSync(c.profileDir)).toBe(true);
    expect(existsSync(c.artifactsDir)).toBe(true);
  });
  it("defaults home to ~/.agent-hub without creating it in this test", () => {
    const c = loadConfig({}, { createDirs: false });
    expect(c.home).toBe(join(homedir(), ".agent-hub"));
    expect(c.port).toBe(4317);
  });
  it("puts the studio folder under home", () => {
    const home = tmp();
    const c = loadConfig({ AGENT_HUB_HOME: home });
    expect(c.studioDir).toBe(join(home, "studio"));
    expect(existsSync(c.studioDir)).toBe(true);
  });
  it("reads PORT", () => {
    expect(loadConfig({ AGENT_HUB_HOME: tmp(), PORT: "5000" }).port).toBe(5000);
  });
});

describe("envSecrets", () => {
  it("reads keys from the env file and tolerates a missing file", () => {
    const dir = tmp();
    const file = join(dir, ".env.local");
    writeFileSync(file, "ANTHROPIC_API_KEY=sk-test\n");
    expect(envSecrets(file).get("ANTHROPIC_API_KEY")).toBe("sk-test");
    expect(envSecrets(file).get("AZURE_OPENAI_API_KEY")).toBeUndefined();
    expect(envSecrets(join(dir, "missing")).get("ANTHROPIC_API_KEY")).toBeUndefined();
  });
});

describe("settings defaults", () => {
  it("match the spec", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      backfillDays: 90,
      refreshDays: 30,
      weeklyCollect: { enabled: false, weekday: 1, hour: 9 },
    });
  });
});
