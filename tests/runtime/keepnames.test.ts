import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import { createChromeRuntime } from "../../server/runtime/browser";

// The server runs under tsx, which compiles with keepNames and wraps inner functions in __name(...).
// Code sent into the page must still work when compiled that way.
const runtime = createChromeRuntime(mkdtempSync(join(tmpdir(), "ah-prof-")), { headless: true });
afterAll(() => runtime.close());

describe("page code compiled like tsx", () => {
  it("snapshot works when built with keepNames", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "ah-kn-")), "snapshot.mjs");
    await build({ entryPoints: [join(__dirname, "../../server/runtime/snapshot.ts")], bundle: true, format: "esm", platform: "node", keepNames: true, external: ["playwright-core"], outfile: out });
    expect(readFileSync(out, "utf8")).toContain("__name(");
    const { snapshot } = await import(pathToFileURL(out).href);
    const page = await runtime.newPage();
    await page.setContent(readFileSync(join(__dirname, "../fixtures/pages/analytics.html"), "utf8"));
    const snap = await snapshot(page);
    expect(snap.text).toMatch(/button "Last 7 days"/);
  });
});
