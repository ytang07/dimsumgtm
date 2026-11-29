import { describe, expect, it } from "vitest";
import { createKeepAwake, createNotifier } from "../../server/publish/system";

describe("notifier", () => {
  it("passes the message as an argument, never inside the script", () => {
    const calls: { cmd: string; args: string[] }[] = [];
    const notify = createNotifier((cmd, args) => void calls.push({ cmd, args }));
    notify('Posted "x"; do shell script "rm -rf ~"');
    expect(calls[0].cmd).toBe("osascript");
    expect(calls[0].args.at(-1)).toBe('Posted "x"; do shell script "rm -rf ~"');
    expect(calls[0].args.slice(0, -1).join(" ")).not.toContain("rm -rf");
  });
});

describe("keepAwake", () => {
  it("runs one caffeinate while on and stops it when off", () => {
    const started: string[][] = [];
    let killed = 0;
    const keepAwake = createKeepAwake((cmd, args) => {
      started.push([cmd, ...args]);
      return { kill: () => void killed++ };
    });
    keepAwake(true);
    keepAwake(true);
    expect(started).toEqual([["caffeinate", "-i", "-w", String(process.pid)]]);
    keepAwake(false);
    keepAwake(false);
    expect(killed).toBe(1);
    keepAwake(true);
    expect(started).toHaveLength(2);
  });
});
