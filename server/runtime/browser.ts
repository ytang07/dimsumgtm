import { chromium, type BrowserContext, type Page } from "playwright-core";

export interface BrowserRuntime {
  newPage(): Promise<Page>;
  close(): Promise<void>;
  isOpen(): boolean;
}

// One visible Chrome with a dedicated profile. Launched on first use; relaunched if the user closes it.
export function createChromeRuntime(profileDir: string, opts: { headless?: boolean } = {}): BrowserRuntime {
  let context: BrowserContext | null = null;
  let launching: Promise<BrowserContext> | null = null;

  const launch = async () => {
    const ctx = await chromium.launchPersistentContext(profileDir, {
      channel: "chrome",
      headless: opts.headless ?? false,
      viewport: null,
      args: ["--disable-blink-features=AutomationControlled"],
      ignoreDefaultArgs: ["--enable-automation"],
    });
    // tsx compiles with keepNames, so functions passed to page.evaluate call __name(); give every page a no-op one.
    await ctx.addInitScript("globalThis.__name ??= (fn) => fn;");
    ctx.on("close", () => {
      context = null;
    });
    return ctx;
  };

  return {
    async newPage() {
      if (!context) {
        launching ??= launch();
        try {
          context = await launching;
        } finally {
          launching = null;
        }
      }
      return context.newPage();
    },
    async close() {
      await context?.close();
      context = null;
    },
    isOpen: () => context !== null,
  };
}

export function humanDelay(minMs = 1500, maxMs = 5000, factor = 1): Promise<void> {
  if (factor <= 0) return Promise.resolve();
  const ms = (minMs + Math.random() * (maxMs - minMs)) * factor;
  return new Promise((resolve) => setTimeout(resolve, ms));
}
