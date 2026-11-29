import type { BrowserRuntime } from "../../server/runtime/browser";

export function fakeRuntime(): BrowserRuntime & { pages: number; closed: number } {
  const state = { pages: 0, closed: 0 };
  return {
    get pages() {
      return state.pages;
    },
    get closed() {
      return state.closed;
    },
    isOpen: () => true,
    close: async () => {},
    newPage: async () => {
      state.pages++;
      let url = "about:blank";
      return {
        goto: async (u: string) => void (url = u),
        url: () => url,
        close: async () => void state.closed++,
        waitForLoadState: async () => {},
        bringToFront: async () => {},
        screenshot: async () => Buffer.from(""),
      } as any;
    },
  } as any;
}

// One fake runtime per profile directory; pages carry `__dir` so fake connectors can answer per login.
export function fakePool(opts: { onNewPage?: (dir: string) => Promise<void> | void } = {}) {
  const dirs: string[] = [];
  const runtimes = new Map<string, ReturnType<typeof fakeRuntime>>();
  const pool = {
    dirs,
    get closed() {
      return [...runtimes.values()].reduce((n, r) => n + r.closed, 0);
    },
    for(dir: string) {
      let r = runtimes.get(dir);
      if (!r) {
        r = fakeRuntime();
        runtimes.set(dir, r);
      }
      const inner = r;
      return {
        ...inner,
        newPage: async () => {
          dirs.push(dir);
          await opts.onNewPage?.(dir);
          return Object.assign(await inner.newPage(), { __dir: dir });
        },
      } as BrowserRuntime;
    },
    release: async () => {},
    closeAll: async () => {},
  };
  return pool;
}
