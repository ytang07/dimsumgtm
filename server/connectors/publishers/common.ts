import type { Locator, Page } from "playwright-core";
import { PostAbort } from "../define";

export interface PosterOptions {
  base?: string;
  // Appended to composer URLs (fixture modes in tests).
  query?: string;
  // How long to wait for the site's "posted" confirmation.
  confirmMs?: number;
}

export const UPLOAD_MS = 2 * 60_000;
export const VIDEO_MS = 10 * 60_000;
export const CONFIRM_MS = 2 * 60_000;

// Composers turn line breaks into paragraphs and trim spaces; anything else is a real difference.
export const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
export const sameText = (a: string, b: string) => normalize(a) === normalize(b);

export async function settle(page: Page, ms = 1500) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

// Types the caption line by line (Enter between lines) without the clipboard.
export async function pasteText(page: Page, box: Locator, text: string) {
  await box.click();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) await page.keyboard.insertText(lines[i]);
    if (i < lines.length - 1) await page.keyboard.press("Enter");
  }
}

export async function checkCaption(box: Locator, caption: string) {
  const shown = await box.innerText();
  if (!sameText(shown, caption)) {
    throw new PostAbort(`The caption in the composer doesn't match the approved one (shows "${normalize(shown).slice(0, 60)}…").`);
  }
}

// Waits until count() reaches `expected`, or stops changing for 5 seconds, or the time runs out.
export async function waitForCount(count: () => Promise<number>, expected: number, timeoutMs: number): Promise<number> {
  const end = Date.now() + timeoutMs;
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() < end) {
    const n = await count();
    if (n >= expected) return n;
    if (n !== last) {
      last = n;
      stableSince = Date.now();
    } else if (n > 0 && Date.now() - stableSince > 5_000) return n;
    await new Promise((r) => setTimeout(r, 250));
  }
  return last;
}

export const absolute = (href: string, page: Page) => new URL(href, page.url()).href;
