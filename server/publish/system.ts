import { execFile, spawn } from "node:child_process";

type Run = (cmd: string, args: string[]) => void;
type Spawn = (cmd: string, args: string[]) => { kill(): void };

const SCRIPT = 'on run argv\ndisplay notification (item 1 of argv) with title "Agent Hub"\nend run';

// macOS notification. The message goes in as an argument so nothing in it is run as script.
export function createNotifier(run: Run = (cmd, args) => void execFile(cmd, args, () => {})) {
  return (message: string) => {
    run("osascript", ["-e", SCRIPT, message]);
  };
}

// Holds `caffeinate -i` (no idle sleep) while on. -w ties it to this process, so it ends with Agent Hub.
export function createKeepAwake(start: Spawn = (cmd, args) => spawn(cmd, args, { stdio: "ignore" })) {
  let child: { kill(): void } | null = null;
  return (on: boolean) => {
    if (on && !child) child = start("caffeinate", ["-i", "-w", String(process.pid)]);
    if (!on && child) {
      child.kill();
      child = null;
    }
  };
}
