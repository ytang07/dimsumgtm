import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { approveDraft, createDraft, getTarget, markTarget } from "../../server/publish/drafts";
import { saveMedia } from "../../server/publish/media";
import { GRACE_MS, postNow, tick, type SchedulerDeps } from "../../server/publish/scheduler";
import { addAccount, addLogin, tempDb } from "../helpers/db";
import { fakePool } from "../helpers/fake-runtime";

const MIN = 60_000;

function setup(post?: SchedulerDeps["post"]) {
  const db = tempDb();
  addLogin(db, "x");
  const acc = addAccount(db, "x", "me");
  db.prepare("insert into connector_settings (connector_id, mode, status) values ('x', 'browser', 'signed_in')").run();
  const m = saveMedia(db, mkdtempSync(join(tmpdir(), "ah-m-")), Buffer.from("img"), "image/png").id;
  const posted: number[] = [];
  const awake: boolean[] = [];
  const notes: string[] = [];
  const deps: SchedulerDeps = {
    db,
    browsers: fakePool(),
    home: "/ah",
    connectors: [],
    artifactsDir: tmpdir(),
    notify: (n) => void notes.push(n),
    keepAwake: (on) => void awake.push(on),
    post:
      post ??
      (async (_d, id) => {
        posted.push(id);
        markTarget(db, id, "posted", {});
        return getTarget(db, id)!;
      }),
  };
  // Approve with times in the future, then shift them to the times under test.
  const draft = (offsets: number[]) => {
    const d = approveDraft(db, createDraft(db, { caption: "hi", mediaIds: [m], targets: offsets.map(() => ({ accountId: acc, scheduledAt: Date.now() + 60 * MIN })) }).id);
    return d.targets.map((t, i) => t.id);
  };
  const at = (id: number, when: number) => db.prepare("update draft_targets set scheduled_at = ? where id = ?").run(when, id);
  return { db, deps, posted, awake, notes, draft, at };
}

describe("scheduler tick", () => {
  it("marks a post more than 15 minutes late as missed and doesn't post it", async () => {
    const { db, deps, posted, notes, draft, at } = setup();
    const [id] = draft([0]);
    const now = Date.now();
    at(id, now - GRACE_MS - MIN);
    const out = await tick(deps, now);
    expect(out.missed).toEqual([id]);
    expect(posted).toEqual([]);
    expect(getTarget(db, id)!.status).toBe("missed");
    expect(notes[0]).toMatch(/Missed a post to X/);
  });

  it("posts due targets oldest first, one tick at a time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const order: number[] = [];
    const { db, deps, draft, at } = setup(async (_d, id) => {
      order.push(id);
      if (order.length === 1) await gate;
      markTarget(db, id, "posted", {});
      return getTarget(db, id)!;
    });
    const [a, b] = draft([0, 0]);
    const now = Date.now();
    at(a, now - MIN);
    at(b, now - 2 * MIN);
    const first = tick(deps, now);
    const second = await tick(deps, now);
    expect(second.posted).toEqual([]);
    release();
    expect((await first).posted).toEqual([b, a]);
    expect(order).toEqual([b, a]);
  });

  it("never posts a draft that isn't approved", async () => {
    const { db, deps, posted, draft, at } = setup();
    const [id] = draft([0]);
    db.prepare("update drafts set status = 'draft'").run();
    at(id, Date.now() - MIN);
    await tick(deps, Date.now());
    expect(posted).toEqual([]);
  });

  it("keeps the Mac awake only when a post is due within the hour", async () => {
    const { deps, awake, draft, at } = setup();
    const [id] = draft([0]);
    const now = Date.now();
    at(id, now + 30 * MIN);
    await tick(deps, now);
    at(id, now + 120 * MIN);
    await tick(deps, now);
    expect(awake).toEqual([true, false]);
  });

  it("post now reschedules to now and posts", async () => {
    const { db, deps, posted, draft, at } = setup();
    const [id] = draft([0]);
    at(id, Date.now() - GRACE_MS - MIN);
    await tick(deps, Date.now());
    expect(getTarget(db, id)!.status).toBe("missed");
    await postNow(deps, id);
    expect(posted).toEqual([id]);
  });
});
