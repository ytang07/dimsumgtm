import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserRuntime } from "../../server/runtime/browser";
import { createBrowserPool, IDLE_MS, profilePath } from "../../server/runtime/pool";

function fakeMake() {
  const made: { dir: string; closed: number; pages: number }[] = [];
  const make = (dir: string): BrowserRuntime => {
    const rec = { dir, closed: 0, pages: 0 };
    made.push(rec);
    return {
      isOpen: () => true,
      close: async () => void rec.closed++,
      newPage: async () => {
        rec.pages++;
        const listeners: (() => void)[] = [];
        return { on: (ev: string, fn: () => void) => ev === "close" && listeners.push(fn), close: async () => listeners.forEach((f) => f()) } as any;
      },
    };
  };
  return { made, make };
}

describe("browser pool", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("same dir, one runtime", () => {
    const { made, make } = fakeMake();
    const pool = createBrowserPool({ make });
    expect(pool.for("/h/p")).toBe(pool.for("/h/p/"));
    pool.for("/h/q");
    expect(made.map((m) => m.dir)).toEqual(["/h/p", "/h/q"]);
  });

  it("closes after the idle time with no tabs", async () => {
    const { made, make } = fakeMake();
    const r = createBrowserPool({ make }).for("/h/p");
    const page = await r.newPage();
    await page.close();
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(made[0].closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(made[0].closed).toBe(1);
  });

  it("an open tab keeps it alive", async () => {
    const { made, make } = fakeMake();
    const r = createBrowserPool({ make }).for("/h/p");
    const a = await r.newPage();
    await r.newPage();
    await a.close();
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(made[0].closed).toBe(0);
  });

  it("a new tab cancels the idle close", async () => {
    const { made, make } = fakeMake();
    const r = createBrowserPool({ make }).for("/h/p");
    await (await r.newPage()).close();
    await vi.advanceTimersByTimeAsync(IDLE_MS / 2);
    await r.newPage();
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(made[0].closed).toBe(0);
  });

  it("relaunch after close", async () => {
    const { made, make } = fakeMake();
    const pool = createBrowserPool({ make });
    const r = pool.for("/h/p");
    await (await r.newPage()).close();
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    await pool.for("/h/p").newPage();
    expect(made).toHaveLength(1);
    expect(made[0].pages).toBe(2);
  });

  it("release closes and forgets", async () => {
    const { made, make } = fakeMake();
    const pool = createBrowserPool({ make });
    pool.for("/h/p");
    await pool.release("/h/p/");
    expect(made[0].closed).toBe(1);
    pool.for("/h/p");
    expect(made).toHaveLength(2);
  });

  it("profilePath joins the home", () => {
    expect(profilePath("/home/ah", { profileDir: "profiles/x-2" })).toBe("/home/ah/profiles/x-2");
  });
});
