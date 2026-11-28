import { describe, expect, it } from "vitest";
import { startReport } from "../../server/jobs/report";
import { createRunManager } from "../../server/runs/manager";
import { addAccount, tempDb } from "../helpers/db";
import { call, scriptedProvider, type Turn } from "../helpers/scripted-provider";

function setup(turns: Turn[]) {
  const db = tempDb();
  const acc = addAccount(db, "linkedin", "me");
  db.prepare("insert into account_snapshots (account_id, captured_at, followers) values (?, ?, 1234)").run(acc, Date.now());
  const runs = createRunManager(db);
  const provider = scriptedProvider(turns);
  return { db, runs, provider, deps: { db, runs, providerFor: () => provider } };
}

describe("report job", () => {
  it("retries once on untraced numbers, then saves with a warning", async () => {
    const { db, runs, provider, deps } = setup([
      [call("account_summary", {})],
      [call("finish_report", { markdown: "# Report\nYou have 1,234 followers and 777 likes." })],
      [call("finish_report", { markdown: "# Report\nYou have 1,234 followers and 778 likes." })],
    ]);
    const runId = startReport(deps, { modelId: 1, request: "followers please", audience: "me" });
    await runs.waitFor(runId);
    const r = db.prepare("select * from reports where run_id = ?").get(runId) as any;
    expect(r.markdown).toContain("778");
    expect(r.markdown.startsWith("> **Check these numbers:**")).toBe(true);
    expect(JSON.parse(r.warnings)).toEqual(["778"]);
    expect(r.markdown).toContain("## Data used");
    expect(r.markdown).toContain("account_summary");
    const retry = provider.requests[2].messages.at(-1)!;
    expect(retry.role === "tool" && JSON.stringify(retry.results)).toContain("777");
  });

  it("saves a clean report without warnings", async () => {
    const { db, runs, deps } = setup([[call("account_summary", {})], [call("finish_report", { markdown: "You have 1,234 followers." })]]);
    const runId = startReport(deps, { modelId: 1, request: "", audience: "partner" });
    await runs.waitFor(runId);
    const r = db.prepare("select * from reports where run_id = ?").get(runId) as any;
    expect(r.warnings).toBeNull();
    expect(r.audience).toBe("partner");
    expect(r.request).toContain("top posts");
  });

  it("uses different instructions for each audience", async () => {
    const a = setup([[call("finish_report", { markdown: "ok" })]]);
    await a.runs.waitFor(startReport(a.deps, { modelId: 1, request: "x", audience: "me" }));
    const b = setup([[call("finish_report", { markdown: "ok" })]]);
    await b.runs.waitFor(startReport(b.deps, { modelId: 1, request: "x", audience: "partner" }));
    expect(a.provider.requests[0].system).toContain("suggestions");
    expect(b.provider.requests[0].system).toContain("partner");
    expect(b.provider.requests[0].system).toContain("No suggestions");
    expect(a.provider.requests[0].system).toContain("say so explicitly");
  });
});
