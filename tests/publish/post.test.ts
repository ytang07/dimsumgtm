import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PostAbort, type Publisher } from "../../server/connectors/define";
import { approveDraft, createDraft, getTarget } from "../../server/publish/drafts";
import { saveMedia } from "../../server/publish/media";
import { claimTarget, GRACE_MS, postTarget, recoverPosting } from "../../server/publish/post";
import { testConnector } from "../helpers/connector";
import { addAccount, addLogin, tempDb } from "../helpers/db";
import { fakePublisher } from "../helpers/fake-publisher";
import { fakePool } from "../helpers/fake-runtime";

function setup(publisher: Publisher, signedIn: boolean | ((dir: string) => boolean) = true) {
  const db = tempDb();
  addLogin(db, "x");
  const acc = addAccount(db, "x", "me");
  db.prepare("insert into connector_settings (connector_id, mode, status) values ('x', 'browser', 'signed_in')").run();
  const m = saveMedia(db, mkdtempSync(join(tmpdir(), "ah-m-")), Buffer.from("img"), "image/png").id;
  const d = approveDraft(db, createDraft(db, { caption: "Hello", mediaIds: [m], targets: [{ accountId: acc, scheduledAt: Date.now() }] }).id);
  const connector = testConnector({ id: "x", name: "X", auth: { loginUrl: "http://127.0.0.1/login", checkSignedIn: async (page: any) => ({ signedIn: typeof signedIn === "function" ? signedIn(page.__dir) : signedIn }) }, publisher });
  const notes: string[] = [];
  const deps = { db, browsers: fakePool(), home: "/ah", connectors: [connector], artifactsDir: mkdtempSync(join(tmpdir(), "ah-a-")), notify: (m: string) => void notes.push(m) };
  return { db, deps, targetId: d.targets[0].id, draftId: d.id, notes, acc, m };
}

describe("postTarget", () => {
  it("posts from the account's own profile", async () => {
    const { publisher } = fakePublisher();
    const { deps, targetId } = setup(publisher);
    expect((await postTarget(deps, targetId)).status).toBe("posted");
    expect(deps.browsers.dirs).toEqual(["/ah/profiles/x-1"]);
  });

  it("removed login fails with nothing opened", async () => {
    const { publisher, calls } = fakePublisher();
    const { db, deps, targetId } = setup(publisher);
    db.prepare("update accounts set login_id = null").run();
    const t = await postTarget(deps, targetId);
    expect(t).toMatchObject({ status: "failed", error: "This account's login was removed. Sign in again on the Connectors page." });
    expect(calls).toHaveLength(0);
    expect(deps.browsers.dirs).toEqual([]);
  });

  it("signed-out login fails only that target", async () => {
    const { publisher, calls } = fakePublisher();
    const { db, deps, targetId, m } = setup(publisher, (dir) => !dir.endsWith("x-2"));
    const two = addLogin(db, "x");
    const acc2 = addAccount(db, "x", "two", "personal", two);
    const d2 = approveDraft(db, createDraft(db, { caption: "Hi two", mediaIds: [m], targets: [{ accountId: acc2, scheduledAt: Date.now() }] }).id);
    const t2 = await postTarget(deps, d2.targets[0].id);
    expect(t2).toMatchObject({ status: "failed", error: "Signed out of X. Sign in on the Connectors page." });
    expect((db.prepare("select status from logins where id = ?").get(two) as any).status).toBe("signed_out");
    expect((await postTarget(deps, targetId)).status).toBe("posted");
    expect(calls).toHaveLength(1);
  });

  it("posts the approved content and records the link", async () => {
    let seenStatus = "";
    const { publisher, calls } = fakePublisher(async (ctx) => {
      seenStatus = getTarget(db, targetId)!.status;
      ctx.submitting();
      return { url: "https://x.com/me/status/1" };
    });
    const { db, deps, targetId, notes } = setup(publisher);
    const t = await postTarget(deps, targetId);
    expect(seenStatus).toBe("posting");
    expect(t).toMatchObject({ status: "posted", postUrl: "https://x.com/me/status/1", error: null });
    expect(calls[0]).toMatchObject({ caption: "Hello", account: { handle: "@me" } });
    expect(calls[0].media).toEqual([expect.objectContaining({ kind: "image" })]);
    expect(notes).toEqual(["Posted to X (@me)"]);
    expect(deps.browsers.closed).toBe(1);
  });

  it("refuses a draft changed after approval, without opening the composer", async () => {
    const { publisher, calls } = fakePublisher();
    const { db, deps, targetId, draftId } = setup(publisher);
    db.prepare("update drafts set caption = 'Sneaky' where id = ?").run(draftId);
    const t = await postTarget(deps, targetId);
    expect(t).toMatchObject({ status: "failed", error: "Changed after approval. Approve the draft again." });
    expect(calls).toHaveLength(0);
    expect((db.prepare("select status from drafts where id = ?").get(draftId) as any).status).toBe("draft");
  });

  it("fails when signed out, without calling the poster", async () => {
    const { publisher, calls } = fakePublisher();
    const { deps, targetId, notes } = setup(publisher, false);
    const t = await postTarget(deps, targetId);
    expect(t).toMatchObject({ status: "failed", error: "Signed out of X. Sign in on the Connectors page." });
    expect(calls).toHaveLength(0);
    expect(notes[0]).toMatch(/Couldn't post to X/);
  });

  it("an abort before the final click is a failure with its reason", async () => {
    const { publisher } = fakePublisher(async () => {
      throw new PostAbort("Caption in the composer didn't match");
    });
    const { deps, targetId } = setup(publisher);
    expect(await postTarget(deps, targetId)).toMatchObject({ status: "failed", error: "Caption in the composer didn't match" });
  });

  it("an error after the final click is unsure, never failed", async () => {
    const { publisher } = fakePublisher(async (ctx) => {
      ctx.submitting();
      throw new Error("Timed out waiting for confirmation");
    });
    const { deps, targetId, notes } = setup(publisher);
    const t = await postTarget(deps, targetId);
    expect(t.status).toBe("unsure");
    expect(t.error).toMatch(/Timed out/);
    expect(notes[0]).toMatch(/Check X/);
  });

  it("posted without a link says so", async () => {
    const { publisher } = fakePublisher(async (ctx) => (ctx.submitting(), {}));
    const { deps, targetId } = setup(publisher);
    expect(await postTarget(deps, targetId)).toMatchObject({ status: "posted", postUrl: null, error: "Posted, but the link wasn't found" });
  });

  it("only posts scheduled targets", async () => {
    const { publisher, calls } = fakePublisher();
    const { db, deps, targetId } = setup(publisher);
    db.prepare("update draft_targets set status = 'posted' where id = ?").run(targetId);
    await postTarget(deps, targetId);
    expect(calls).toHaveLength(0);
  });
});

describe("late and double posts", () => {
  it("never clicks the final button once a post is past its grace period", async () => {
    let clicked = false;
    const { publisher } = fakePublisher(async (ctx) => {
      ctx.submitting();
      clicked = true;
      return { url: "https://x.com/me/status/1" };
    });
    const { db, deps, targetId, draftId } = setup(publisher);
    // Keep the approval valid: move the time and re-stamp, as a reschedule would.
    const { rescheduleTarget } = await import("../../server/publish/drafts");
    rescheduleTarget(db, targetId, Date.now() - GRACE_MS - 60_000);
    expect((db.prepare("select status from drafts where id = ?").get(draftId) as any).status).toBe("approved");
    const t = await postTarget(deps, targetId);
    expect(clicked).toBe(false);
    expect(t).toMatchObject({ status: "missed" });
    expect(t.error).toMatch(/late/i);
  });

  it("claims a target only once", () => {
    const { db, targetId } = setup(fakePublisher().publisher);
    expect(claimTarget(db, targetId)).toBe(true);
    expect(claimTarget(db, targetId)).toBe(false);
    expect(getTarget(db, targetId)!.status).toBe("posting");
  });
});

describe("recoverPosting", () => {
  it("turns an interrupted post into unsure", async () => {
    const { db, targetId } = setup(fakePublisher().publisher);
    db.prepare("update draft_targets set status = 'posting' where id = ?").run(targetId);
    expect(recoverPosting(db)).toBe(1);
    expect(getTarget(db, targetId)!.status).toBe("unsure");
  });
});
