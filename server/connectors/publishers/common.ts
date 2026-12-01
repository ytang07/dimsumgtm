import type { Locator, Page } from "playwright-core";
import { PostAbort } from "../define";

export interface PosterOptions {
  base?: string;
  // Appended to composer URLs (fixture modes in tests).
  query?: string;
  // How long to wait for the site's "posted" confirmation.
  confirmMs?: number;
  // The gap before each key while typing the caption (tests use no gap).
  pace?: Pace;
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

// The keys to press for a caption, one character (or Enter) at a time. A line that ends in a #hashtag or @mention gets a
// space before Enter, so the site's suggestion list closes instead of Enter picking a suggestion. The caption's last line
// gets none: nothing presses Enter after it, and a trailing space would be posted.
export function keystrokes(text: string): string[] {
  const keys: string[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  lines.forEach((line, i) => {
    keys.push(...line);
    const last = i === lines.length - 1;
    if (!last && /(^|\s)[#@][^\s#@]+$/.test(line)) keys.push(" ");
    if (!last) keys.push("Enter");
  });
  return keys;
}

// A person's typing rhythm: a varied gap between keys, longer after words and sentences, now and then a pause to think.
// `scale` shrinks the gaps for long captions so they don't take minutes.
export function humanDelay(prev: string | undefined, key: string, scale = 1, rand = Math.random): number {
  let ms = 45 + rand() * 90;
  if (prev === " ") ms += rand() * 60;
  if (prev && /[.!?:]/.test(prev)) ms += 150 + rand() * 250;
  if (key === "Enter" || prev === "Enter") ms += 200 + rand() * 300;
  if (rand() < 0.03) ms += 300 + rand() * 600;
  return Math.round(ms * scale);
}

export type Pace = (prev: string | undefined, key: string, scale: number) => number;
const AVERAGE_MS = 110;
const MAX_TYPING_MS = 90_000;

// Types the caption key by key at a person's pace, without the clipboard.
export async function typeText(page: Page, box: Locator, text: string, pace: Pace = humanDelay) {
  await box.click();
  const keys = keystrokes(text);
  const scale = Math.min(1, MAX_TYPING_MS / Math.max(1, keys.length * AVERAGE_MS));
  let prev: string | undefined;
  for (const key of keys) {
    const ms = pace(prev, key, scale);
    if (ms > 0) await page.waitForTimeout(ms);
    if (key === "Enter") await page.keyboard.press("Enter");
    else await page.keyboard.type(key);
    prev = key;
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
