import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import type { Capability } from "../connectors/define";
import type { Part, ToolSpec } from "../providers/types";
import { humanDelay } from "../runtime/browser";
import { resolveRef, snapshot, type RefInfo } from "../runtime/snapshot";
import type { Policy } from "./policy";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });

export function browserToolSpecs(capability: Capability): ToolSpec[] {
  const specs: ToolSpec[] = [
    { name: "navigate", description: "Open a URL in the current tab. Only this site's pages are allowed.", parameters: obj({ url: { type: "string" } }, ["url"]) },
    { name: "read_page", description: "Read the current page as text. Controls have refs like [e12] to use with click.", parameters: obj({}) },
    { name: "click", description: "Click a control by its ref from the latest read_page.", parameters: obj({ ref: { type: "string" } }, ["ref"]) },
    { name: "scroll", description: "Scroll the page to load more content.", parameters: obj({ direction: { type: "string", enum: ["up", "down"] } }, ["direction"]) },
    { name: "select", description: "Choose an option in a dropdown by ref.", parameters: obj({ ref: { type: "string" }, value: { type: "string" } }, ["ref", "value"]) },
    { name: "screenshot", description: "See the current page as an image. Prefer read_page for numbers.", parameters: obj({}) },
    { name: "wait", description: "Wait for the page to finish loading (max 5000 ms).", parameters: obj({ ms: { type: "number" } }, ["ms"]) },
    {
      name: "record",
      description:
        "Save data you read. Each item must match the output format and include sourceUrl: the page you read it on. Numbers may be copied as shown (e.g. \"12.4K\").",
      parameters: obj({ items: { type: "array", items: { type: "object" } } }, ["items"]),
    },
    { name: "report_signed_out", description: "Call this if the site shows a login page instead of your account.", parameters: obj({ reason: { type: "string" } }, ["reason"]) },
    { name: "finish", description: "Call when everything requested has been recorded.", parameters: obj({ summary: { type: "string" } }, ["summary"]) },
  ];
  if (capability.allowTypeInto.length) {
    specs.splice(5, 0, {
      name: "type",
      description: `Type into a field by ref. Only allowed for: ${capability.allowTypeInto.join(", ")}.`,
      parameters: obj({ ref: { type: "string" }, text: { type: "string" } }, ["ref", "text"]),
    });
  }
  return specs;
}

export const normalizeUrl = (u: string) => {
  try {
    const url = new URL(u);
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return u;
  }
};

export type ToolOutcome =
  | { kind: "result"; content: Part[]; isError?: boolean; refusal?: string; screenshotPath?: string }
  | { kind: "finish"; summary: string }
  | { kind: "signed_out"; reason: string };

export interface ToolEnv {
  page: Page;
  policy: Policy;
  capability: Capability;
  visited: Set<string>;
  refs: Map<string, RefInfo>;
  records: unknown[];
  artifactsDir: string;
  paceFactor: number;
  minDelayMs: number;
  readCounts?: Map<string, number>;
}

const text = (t: string, isError = false): ToolOutcome => ({ kind: "result", content: [{ type: "text", text: t }], isError });
const refusal = (reason: string): ToolOutcome => ({ kind: "result", content: [{ type: "text", text: `Refused: ${reason}` }], isError: true, refusal: reason });

let shotN = 0;
async function shoot(env: ToolEnv): Promise<string | undefined> {
  try {
    mkdirSync(env.artifactsDir, { recursive: true });
    const path = join(env.artifactsDir, `${Date.now()}-${++shotN}.png`);
    await env.page.screenshot({ path, timeout: 10_000 });
    return path;
  } catch {
    return undefined;
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
}

function markVisited(env: ToolEnv) {
  env.visited.add(normalizeUrl(env.page.url()));
}

export async function executeTool(name: string, args: any, env: ToolEnv): Promise<ToolOutcome> {
  const { page, policy } = env;
  const pace = () => humanDelay(Math.max(env.minDelayMs, 1500), 5000, env.paceFactor);
  switch (name) {
    case "navigate": {
      const url = String(args?.url ?? "");
      const v = policy.checkUrl(url);
      if (!v.ok) return refusal(v.reason);
      const p = policy.tick("page");
      if (!p.ok) return refusal(p.reason);
      await pace();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await settle(page);
      const landed = policy.checkUrl(page.url());
      if (!landed.ok) {
        await page.goBack().catch(() => {});
        return refusal(`the site redirected off its allowed pages (${landed.reason})`);
      }
      markVisited(env);
      return { kind: "result", content: [{ type: "text", text: `Now at ${page.url()}. Call read_page to see it.` }], screenshotPath: await shoot(env) };
    }
    case "read_page": {
      const snap = await snapshot(page);
      env.refs.clear();
      for (const [k, v] of snap.refs) env.refs.set(k, v);
      markVisited(env);
      const key = normalizeUrl(page.url());
      env.readCounts ??= new Map();
      const n = (env.readCounts.get(key) ?? 0) + 1;
      env.readCounts.set(key, n);
      const nudge = n >= 3 ? `\n\nNote: you've read this page ${n} times without recording. Record what it shows now (leave out counts that aren't shown), or move on to the next post.` : "";
      return text(snap.text + nudge);
    }
    case "click": {
      const info = env.refs.get(String(args?.ref));
      if (!info) return text(`Unknown ref ${args?.ref}. Call read_page first.`, true);
      const v = policy.checkClick(info);
      if (!v.ok) return refusal(v.reason);
      await pace();
      const before = page.url();
      await resolveRef(page, String(args.ref)).click({ timeout: 10_000 });
      await settle(page);
      const landed = policy.checkUrl(page.url());
      if (!landed.ok) {
        await page.goBack().catch(() => {});
        return refusal(`that click left the allowed pages (${landed.reason})`);
      }
      markVisited(env);
      const moved = page.url() !== before ? ` Page is now ${page.url()}.` : "";
      return { kind: "result", content: [{ type: "text", text: `Clicked ${info.role} "${info.name}".${moved} Call read_page to see the result.` }], screenshotPath: await shoot(env) };
    }
    case "scroll": {
      await pace();
      await page.mouse.wheel(0, args?.direction === "up" ? -900 : 900);
      await settle(page);
      return text("Scrolled. Call read_page to see new content.");
    }
    case "select": {
      const info = env.refs.get(String(args?.ref));
      if (!info) return text(`Unknown ref ${args?.ref}. Call read_page first.`, true);
      const v = policy.checkClick(info);
      if (!v.ok) return refusal(v.reason);
      await pace();
      await resolveRef(page, String(args.ref)).selectOption(String(args.value), { timeout: 10_000 });
      await settle(page);
      return text(`Selected "${args.value}".`);
    }
    case "type": {
      const info = env.refs.get(String(args?.ref));
      if (!info) return text(`Unknown ref ${args?.ref}. Call read_page first.`, true);
      const v = policy.checkType(info);
      if (!v.ok) return refusal(v.reason);
      await pace();
      await resolveRef(page, String(args.ref)).fill(String(args.text ?? ""), { timeout: 10_000 });
      return text("Typed.");
    }
    case "screenshot": {
      const buf = await page.screenshot({ timeout: 10_000 });
      return { kind: "result", content: [{ type: "image", mediaType: "image/png", base64: buf.toString("base64") }] };
    }
    case "wait": {
      const ms = Math.min(Math.max(Number(args?.ms) || 0, 0), 5000);
      await page.waitForTimeout(ms);
      return text(`Waited ${ms} ms.`);
    }
    case "record": {
      const items: unknown[] = Array.isArray(args?.items) ? args.items : [];
      const errors: string[] = [];
      let saved = 0;
      items.forEach((item, i) => {
        const parsed = env.capability.output.safeParse(item);
        if (!parsed.success) {
          errors.push(`item ${i}: ${parsed.error.issues.map((x) => `${x.path.join(".") || "(item)"} ${x.message}`).join("; ")}`);
          return;
        }
        const src = normalizeUrl(String((parsed.data as { sourceUrl?: string }).sourceUrl ?? ""));
        if (!env.visited.has(src)) {
          errors.push(`item ${i}: sourceUrl ${src} was not visited in this run; only record numbers from pages you opened`);
          return;
        }
        env.records.push(parsed.data);
        saved++;
        env.readCounts?.clear();
      });
      const msg = `Saved ${saved} of ${items.length}.` + (errors.length ? `\nRejected:\n${errors.join("\n")}` : "");
      return text(msg, errors.length > 0 && saved === 0);
    }
    case "report_signed_out":
      return { kind: "signed_out", reason: String(args?.reason ?? "login page shown") };
    case "finish":
      return { kind: "finish", summary: String(args?.summary ?? "") };
    default:
      return text(`Unknown tool ${name}`, true);
  }
}
