import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";

export interface BrowserRuntime {
  newPage(): Promise<Page>;
  close(): Promise<void>;
  isOpen(): boolean;
}

export function chromeLaunchOptions(headless: boolean) {
  return {
    channel: "chrome",
    headless,
    viewport: null,
    // Playwright turns the sandbox off by default, which makes Chrome show a warning bar.
    chromiumSandbox: true,
    args: ["--disable-blink-features=AutomationControlled", "--hide-crash-restore-bubble"],
    ignoreDefaultArgs: ["--enable-automation"],
  };
}

// Chrome is often stopped hard (a dev-server restart kills it), and then reports a crash on the
// next launch. Record the last exit as clean before launching.
export function markCleanExit(profileDir: string): void {
  const file = join(profileDir, "Default", "Preferences");
  try {
    const prefs = JSON.parse(readFileSync(file, "utf8"));
    prefs.profile = { ...(prefs.profile ?? {}), exit_type: "Normal", exited_cleanly: true };
    writeFileSync(file, JSON.stringify(prefs));
  } catch {
    // New profile or unreadable file: nothing to fix.
  }
}

// One visible Chrome with a dedicated profile. Launched on first use; relaunched if the user closes it.
export function createChromeRuntime(profileDir: string, opts: { headless?: boolean } = {}): BrowserRuntime {
  let context: BrowserContext | null = null;
  let launching: Promise<BrowserContext> | null = null;
  const claimed = new WeakSet<Page>();

  const launch = async () => {
    markCleanExit(profileDir);
    const ctx = await chromium.launchPersistentContext(profileDir, chromeLaunchOptions(opts.headless ?? false));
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
      // Use the blank tab Chrome opens at launch rather than leaving it empty beside ours.
      const blank = context.pages().find((p) => p.url() === "about:blank" && !claimed.has(p));
      if (blank) {
        claimed.add(blank);
        await blank.evaluate("globalThis.__name ??= (fn) => fn;").catch(() => {});
        return blank;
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
