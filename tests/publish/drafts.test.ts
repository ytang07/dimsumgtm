import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approveDraft,
  cancelTarget,
  contentHash,
  createDraft,
  DraftLockedError,
  DraftProblemsError,
  draftProblems,
  getDraft,
  listQueue,
  markTarget,
  rescheduleTarget,
  updateDraft,
} from "../../server/publish/drafts";
import { saveMedia } from "../../server/publish/media";
import { addAccount, addLogin, tempDb } from "../helpers/db";

const HOUR = 3_600_000;

function seed() {
  const db = tempDb();
  const dir = mkdtempSync(join(tmpdir(), "ah-media-"));
  addLogin(db, "x");
  addLogin(db, "instagram");
  const x = addAccount(db, "x", "me");
  const ig = addAccount(db, "instagram", "oss4", "creator");
  for (const c of ["x", "instagram"]) db.prepare("insert into connector_settings (connector_id, mode, status) values (?, 'browser', 'signed_in')").run(c);
  const a = saveMedia(db, dir, Buffer.from("a"), "image/png").id;
  const b = saveMedia(db, dir, Buffer.from("b"), "image/png").id;
  const at = Date.now() + HOUR;
  return { db, x, ig, a, b, at };
}

describe("drafts", () => {
  it("approving freezes the draft and schedules its targets", () => {
    const { db, x, ig, a, b, at } = seed();
    const d = createDraft(db, { caption: "Launch day", mediaIds: [a, b], targets: [{ accountId: x, scheduledAt: at }, { accountId: ig, scheduledAt: at + HOUR }] });
    expect(d.status).toBe("draft");
    expect(d.targets.map((t) => t.status)).toEqual(["pending", "pending"]);
    const approved = approveDraft(db, d.id);
    expect(approved.status).toBe("approved");
    expect(approved.targets.map((t) => t.status)).toEqual(["scheduled", "scheduled"]);
    expect((db.prepare("select approved_hash h from drafts where id = ?").get(d.id) as any).h).toBe(contentHash(db, d.id));
    expect(listQueue(db).map((t) => t.platform)).toEqual(["x", "instagram"]);
  });

  it("won't approve a draft with problems, and says which target", () => {
    const { db, x, ig, a, at } = seed();
    const d = createDraft(db, { caption: "a".repeat(281), mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }, { accountId: ig, scheduledAt: at }] });
    try {
      approveDraft(db, d.id);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(DraftProblemsError);
      expect((err as DraftProblemsError).problems).toEqual([{ targetId: d.targets[0].id, problems: ["X allows 280 characters; this is 281."] }]);
    }
    expect(getDraft(db, d.id)!.status).toBe("draft");
  });

  it("uses a per-target caption when one is set", () => {
    const { db, x, a, at } = seed();
    const d = createDraft(db, { caption: "a".repeat(400), mediaIds: [a], targets: [{ accountId: x, scheduledAt: at, captionOverride: "short" }] });
    expect(approveDraft(db, d.id).status).toBe("approved");
  });

  it("editing an approved draft takes the approval away", () => {
    const { db, x, a, b, at } = seed();
    const d = approveDraft(db, createDraft(db, { caption: "one", mediaIds: [a, b], targets: [{ accountId: x, scheduledAt: at }] }).id);
    const edited = updateDraft(db, d.id, { caption: "two", mediaIds: [a, b], targets: [{ accountId: x, scheduledAt: at }] });
    expect(edited.status).toBe("draft");
    expect(edited.targets.map((t) => t.status)).toEqual(["pending"]);
    expect((db.prepare("select approved_hash h from drafts where id = ?").get(d.id) as any).h).toBeNull();
  });

  it("the fingerprint changes with media order and caption", () => {
    const { db, x, a, b, at } = seed();
    const d = createDraft(db, { caption: "one", mediaIds: [a, b], targets: [{ accountId: x, scheduledAt: at }] });
    const h1 = contentHash(db, d.id);
    updateDraft(db, d.id, { caption: "one", mediaIds: [b, a], targets: [{ accountId: x, scheduledAt: at }] });
    const h2 = contentHash(db, d.id);
    updateDraft(db, d.id, { caption: "one!", mediaIds: [b, a], targets: [{ accountId: x, scheduledAt: at }] });
    expect(new Set([h1, h2, contentHash(db, d.id)]).size).toBe(3);
  });

  it("a signed-out account is a problem", () => {
    const { db, x, a, at } = seed();
    db.prepare("update logins set status = 'signed_out' where platform = 'x'").run();
    const d = createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }] });
    expect(() => approveDraft(db, d.id)).toThrow(DraftProblemsError);
    try {
      approveDraft(db, d.id);
    } catch (err) {
      expect((err as DraftProblemsError).problems[0].problems).toContain("Sign in to @me on X first.");
    }
  });

  it("an account with no login is a problem", () => {
    const { db, x, a, at } = seed();
    db.prepare("update accounts set login_id = null where id = ?").run(x);
    const d = createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }] });
    expect(draftProblems(db, d.id)[0].problems).toContain("Sign in to @me on X first.");
  });

  it("a time in the past is a problem", () => {
    const { db, x, a } = seed();
    const d = createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: Date.now() - HOUR }] });
    expect(() => approveDraft(db, d.id)).toThrow(DraftProblemsError);
  });

  it("a draft with a published target can't be edited", () => {
    const { db, x, a, at } = seed();
    const d = approveDraft(db, createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }] }).id);
    markTarget(db, d.targets[0].id, "posted", { postUrl: "https://x.com/me/status/1" });
    expect(() => updateDraft(db, d.id, { caption: "new", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }] })).toThrow(DraftLockedError);
  });

  it("reschedule keeps the approval; cancel stops a target", () => {
    const { db, x, ig, a, at } = seed();
    const d = approveDraft(db, createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }, { accountId: ig, scheduledAt: at }] }).id);
    markTarget(db, d.targets[0].id, "failed", { error: "boom" });
    rescheduleTarget(db, d.targets[0].id, at + HOUR);
    const after = getDraft(db, d.id)!;
    expect(after.targets.find((t) => t.id === d.targets[0].id)).toMatchObject({ status: "scheduled", scheduledAt: at + HOUR, error: null });
    expect((db.prepare("select approved_hash h from drafts where id = ?").get(d.id) as any).h).toBe(contentHash(db, d.id));
    cancelTarget(db, d.targets[1].id);
    expect(getDraft(db, d.id)!.targets.find((t) => t.id === d.targets[1].id)!.status).toBe("canceled");
  });

  it("an unsure post can't be canceled, so its record stays", () => {
    const { db, x, a, at } = seed();
    const d = approveDraft(db, createDraft(db, { caption: "hi", mediaIds: [a], targets: [{ accountId: x, scheduledAt: at }] }).id);
    markTarget(db, d.targets[0].id, "unsure", { error: "?" });
    expect(() => cancelTarget(db, d.targets[0].id)).toThrow();
  });
});

