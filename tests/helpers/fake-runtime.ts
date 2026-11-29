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
