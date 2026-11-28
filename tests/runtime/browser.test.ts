import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chromeLaunchOptions, markCleanExit } from "../../server/runtime/browser";

describe("chrome launch", () => {
  it("keeps Chrome's sandbox on and hides the restore prompt", () => {
    const o = chromeLaunchOptions(false);
    expect(o.chromiumSandbox).toBe(true);
    expect(o.args).toContain("--hide-crash-restore-bubble");
    expect(o.ignoreDefaultArgs).toContain("--enable-automation");
  });

  it("records the last exit as clean so Chrome doesn't report a crash", () => {
    const dir = mkdtempSync(join(tmpdir(), "ah-prof-"));
    mkdirSync(join(dir, "Default"));
    const prefs = join(dir, "Default", "Preferences");
    writeFileSync(prefs, JSON.stringify({ profile: { exit_type: "Crashed", exited_cleanly: false, name: "x" }, other: 1 }));
    markCleanExit(dir);
    const out = JSON.parse(readFileSync(prefs, "utf8"));
    expect(out.profile).toEqual({ exit_type: "Normal", exited_cleanly: true, name: "x" });
    expect(out.other).toBe(1);
  });

  it("does nothing for a new or unreadable profile", () => {
    const dir = mkdtempSync(join(tmpdir(), "ah-prof-"));
    expect(() => markCleanExit(dir)).not.toThrow();
    mkdirSync(join(dir, "Default"));
    writeFileSync(join(dir, "Default", "Preferences"), "{not json");
    expect(() => markCleanExit(dir)).not.toThrow();
  });
});
