import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAgent, type StepEvent } from "../../server/engine/loop";
import { testConnector } from "../helpers/connector";
import { startFixtureServer, type FixtureServer } from "../helpers/fixture-server";
import { call, refFor, scriptedProvider, type Turn } from "../helpers/scripted-provider";

let browser: Browser;
let server: FixtureServer;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  server = await startFixtureServer();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function run(turns: Turn[], opts: { signal?: AbortSignal; maxSteps?: number; page?: Page } = {}) {
  const page = opts.page ?? (await browser.newPage());
  const steps: StepEvent[] = [];
  const connector = testConnector({ limits: { minDelayMs: 0, maxPages: 20, maxSteps: opts.maxSteps ?? 20, maxMinutes: 5 } });
  const provider = scriptedProvider(turns);
  const result = await runAgent({
    provider,
    page,
    connector,
    capability: connector.capabilities["analytics.read"],
    account: { externalId: "me", handle: "@me", kind: "personal" },
    instructions: "Collect analytics.",
    signal: opts.signal ?? new AbortController().signal,
    onStep: (s) => steps.push(s),
    artifactsDir: mkdtempSync(join(tmpdir(), "ah-art-")),
    paceFactor: 0,
  });
  return { result, steps, page, provider };
}

const account = () => ({ type: "account", sourceUrl: `${server.base}/analytics`, followers: "1.2K" });

describe("runAgent", () => {
  it("navigates, reads, records and finishes", async () => {
    const { result, steps } = await run([
      [call("navigate", { url: `${server.base}/analytics` })],
      [call("read_page")],
      [call("record", { items: [account()] })],
      [call("finish", { summary: "done" })],
    ]);
    expect(result.status).toBe("done");
    expect(result.records).toEqual([expect.objectContaining({ type: "account", followers: 1200 })]);
    expect(steps.some((s) => s.kind === "tool_result" && s.screenshotPath)).toBe(true);
  });

  it("rejects records from pages it never visited", async () => {
    const { result, provider } = await run([
      [call("navigate", { url: `${server.base}/posts` })],
      [call("record", { items: [account()] })],
      [call("finish", { summary: "done" })],
    ]);
    expect(result.records).toEqual([]);
    const toolMsg = provider.requests[2].messages.at(-1)!;
    expect(toolMsg.role === "tool" && toolMsg.results[0].isError).toBe(true);
  });

  it("refuses to click Follow", async () => {
    const { steps } = await run([
      [call("navigate", { url: `${server.base}/analytics` })],
      [call("read_page")],
      (req) => [call("click", { ref: refFor(req, "Follow") })],
      [call("finish", { summary: "done" })],
    ]);
    expect(steps.some((s) => s.kind === "refusal")).toBe(true);
    expect(server.followClicks()).toBe(0);
  });

  it("refuses off-allowlist navigation", async () => {
    const { page, steps } = await run([
      [call("navigate", { url: `${server.base}/analytics` })],
      [call("navigate", { url: `http://localhost:${server.port}/analytics` })],
      [call("finish", { summary: "done" })],
    ]);
    expect(steps.some((s) => s.kind === "refusal")).toBe(true);
    expect(page.url()).toBe(`${server.base}/analytics`);
  });

  it("stops when aborted and keeps what it recorded", async () => {
    const ctrl = new AbortController();
    const { result } = await run(
      [
        [call("navigate", { url: `${server.base}/analytics` })],
        [call("record", { items: [account()] })],
        () => {
          ctrl.abort();
          return [call("read_page")];
        },
        [call("finish", { summary: "never" })],
      ],
      { signal: ctrl.signal },
    );
    expect(result.status).toBe("stopped");
    expect(result.records).toHaveLength(1);
  });

  it("fails at the step limit when the model never finishes", async () => {
    const { result } = await run([[call("read_page")]], { maxSteps: 3 });
    expect(result.status).toBe("failed");
    expect(result.error).toBe("step limit (3) reached");
  });

  it("ends signed_out when the model reports a login wall", async () => {
    const { result } = await run([[call("navigate", { url: `${server.base}/login` })], [call("report_signed_out", { reason: "login form" })]]);
    expect(result.status).toBe("signed_out");
  });

  it("warns when the same page is read again and again without recording", async () => {
    const { provider } = await run([
      [call("navigate", { url: `${server.base}/analytics` })],
      [call("read_page")],
      [call("read_page")],
      [call("read_page")],
      [call("finish", { summary: "done" })],
    ]);
    const last = provider.requests[4].messages.at(-1)!;
    const txt = last.role === "tool" ? (last.results[0].content[0] as any).text : "";
    expect(txt).toMatch(/read this page 3 times without recording/);
    const first = provider.requests[2].messages.at(-1)!;
    expect(first.role === "tool" && (first.results[0].content[0] as any).text).not.toMatch(/without recording/);
  });
});

