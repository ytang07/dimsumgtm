import { join, resolve } from "node:path";
import { createChromeRuntime, type BrowserRuntime } from "./browser";

// A profile's Chrome closes this long after its last tab closes, so a dozen accounts don't keep a dozen windows open.
export const IDLE_MS = 10 * 60_000;

export interface BrowserPool {
  // The runtime for one Chrome profile. Chrome can't open one profile twice, so there's one per directory.
  for(profileDir: string): BrowserRuntime;
  release(profileDir: string): Promise<void>;
  closeAll(): Promise<void>;
}

export const profilePath = (home: string, login: { profileDir: string }) => join(home, login.profileDir);

const keyOf = (dir: string) => resolve(dir);

export function createBrowserPool(opts: { idleMs?: number; make?: (dir: string) => BrowserRuntime } = {}): BrowserPool {
  const idleMs = opts.idleMs ?? IDLE_MS;
  const make = opts.make ?? ((dir: string) => createChromeRuntime(dir));
  const entries = new Map<string, { runtime: BrowserRuntime; cancel(): void }>();

  const wrap = (inner: BrowserRuntime) => {
    let open = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
    };
    const runtime: BrowserRuntime = {
      async newPage() {
        cancel();
        const page = await inner.newPage();
        open++;
        let counted = true;
        page.on("close", () => {
          if (!counted) return;
          counted = false;
          open = Math.max(0, open - 1);
          if (open === 0) {
            cancel();
            timer = setTimeout(() => void inner.close().catch(() => {}), idleMs);
            timer.unref?.();
          }
        });
        return page;
      },
      close: () => {
        cancel();
        open = 0;
        return inner.close();
      },
      isOpen: () => inner.isOpen(),
    };
    return { runtime, cancel };
  };

  return {
    for(profileDir) {
      const key = keyOf(profileDir);
      let e = entries.get(key);
      if (!e) {
        e = wrap(make(key));
        entries.set(key, e);
      }
      return e.runtime;
    },
    async release(profileDir) {
      const key = keyOf(profileDir);
      const e = entries.get(key);
      entries.delete(key);
      await e?.runtime.close().catch(() => {});
    },
    async closeAll() {
      const all = [...entries.values()];
      entries.clear();
      await Promise.all(all.map((e) => e.runtime.close().catch(() => {})));
    },
  };
}
