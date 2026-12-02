import { createHash } from "node:crypto";
import { accountLogin } from "../connectors/logins";
import type { Db } from "../db/client";
import { checkTarget, type Site } from "./limits";
import { getMedia, publicMedia, type MediaRow } from "./media";

export const POST_SITES: Record<Site, string> = { instagram: "Instagram", x: "X", linkedin: "LinkedIn" };
const PAST_TOLERANCE_MS = 60_000;

export type TargetStatus = "pending" | "scheduled" | "posting" | "posted" | "failed" | "missed" | "unsure" | "canceled";

export interface DraftInput {
  caption: string;
  title?: string;
  mediaIds: number[];
  /** Per-site captions kept on the draft itself, so they last before any account is picked. A target's own override wins. */
  siteCaptions?: Partial<Record<Site, string>>;
  /** The Studio piece the draft was made from, kept so its caption can be generated again. Set on create only. */
  studio?: { projectId: number; key: string };
  targets: { accountId: number; scheduledAt: number; captionOverride?: string }[];
}

export interface TargetView {
  id: number;
  draftId: number;
  accountId: number;
  platform: Site;
  handle: string;
  accountKind: string;
  scheduledAt: number;
  captionOverride: string | null;
  caption: string;
  status: TargetStatus;
  postUrl: string | null;
  error: string | null;
  screenshotBefore: string | null;
  screenshotAfter: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface DraftView {
  id: number;
  status: "draft" | "approved" | "canceled";
  caption: string;
  title: string | null;
  siteCaptions: Partial<Record<Site, string>>;
  studio: { projectId: number; key: string } | null;
  media: Omit<MediaRow, "path">[];
  targets: TargetView[];
  approvedAt: number | null;
  updatedAt: number;
}

export class DraftProblemsError extends Error {
  constructor(public problems: { targetId: number; problems: string[] }[]) {
    super("Fix the problems before approving");
  }
}
export class DraftLockedError extends Error {
  constructor(message = "Part of this draft is already posted or posting, so it can't be changed. Make a new draft instead.") {
    super(message);
  }
}
export class DraftInputError extends Error {}

const TARGET_SELECT = `select t.*, a.platform, a.handle, a.kind account_kind, d.caption draft_caption
  from draft_targets t join accounts a on a.id = t.account_id join drafts d on d.id = t.draft_id`;

const toTarget = (r: any): TargetView => ({
  id: r.id,
  draftId: r.draft_id,
  accountId: r.account_id,
  platform: r.platform,
  handle: r.handle,
  accountKind: r.account_kind,
  scheduledAt: r.scheduled_at,
  captionOverride: r.caption_override,
  caption: r.caption_override ?? r.draft_caption,
  status: r.status,
  postUrl: r.post_url,
  error: r.error,
  screenshotBefore: r.screenshot_before,
  screenshotAfter: r.screenshot_after,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
});

function mediaOf(db: Db, draftId: number): MediaRow[] {
  return (db.prepare("select media_id from draft_media where draft_id = ? order by position").all(draftId) as { media_id: number }[]).map(
    (r) => getMedia(db, r.media_id)!,
  );
}

export function draftMedia(db: Db, draftId: number): MediaRow[] {
  return mediaOf(db, draftId);
}

export function getTarget(db: Db, id: number): TargetView | undefined {
  const r = db.prepare(`${TARGET_SELECT} where t.id = ? and t.user_id = 'local'`).get(id);
  return r ? toTarget(r) : undefined;
}

export function getDraft(db: Db, id: number): DraftView | undefined {
  const d = db.prepare("select * from drafts where id = ? and user_id = 'local'").get(id) as any;
  if (!d) return undefined;
  return {
    id: d.id,
    status: d.status,
    caption: d.caption,
    title: d.title,
    siteCaptions: JSON.parse(d.site_captions ?? "{}"),
    studio: d.studio_project_id != null && d.studio_piece_key ? { projectId: d.studio_project_id, key: d.studio_piece_key } : null,
    media: mediaOf(db, id).map(publicMedia),
    targets: (db.prepare(`${TARGET_SELECT} where t.draft_id = ? order by t.scheduled_at, t.id`).all(id) as any[]).map(toTarget),
    approvedAt: d.approved_at,
    updatedAt: d.updated_at,
  };
}

export function listDrafts(db: Db): DraftView[] {
  return (db.prepare("select id from drafts where user_id = 'local' order by updated_at desc").all() as { id: number }[]).map((r) => getDraft(db, r.id)!);
}

export function listQueue(db: Db): TargetView[] {
  return (db.prepare(`${TARGET_SELECT} where t.user_id = 'local' order by t.scheduled_at, t.id`).all() as any[]).map(toTarget);
}

function validate(db: Db, input: DraftInput) {
  for (const id of input.mediaIds) if (!getMedia(db, id)) throw new DraftInputError(`Media ${id} not found`);
  for (const t of input.targets) {
    const acc = db.prepare("select platform from accounts where id = ? and user_id = 'local'").get(t.accountId) as { platform: string } | undefined;
    if (!acc) throw new DraftInputError(`Account ${t.accountId} not found`);
    if (!(acc.platform in POST_SITES)) throw new DraftInputError(`Posting to ${acc.platform} isn't supported`);
  }
}

function writeParts(db: Db, id: number, input: DraftInput) {
  db.prepare("delete from draft_media where draft_id = ?").run(id);
  db.prepare("delete from draft_targets where draft_id = ?").run(id);
  const m = db.prepare("insert into draft_media (draft_id, media_id, position) values (?, ?, ?)");
  input.mediaIds.forEach((mid, i) => m.run(id, mid, i));
  const t = db.prepare("insert into draft_targets (draft_id, account_id, scheduled_at, caption_override, status) values (?, ?, ?, ?, 'pending')");
  for (const x of input.targets) t.run(id, x.accountId, x.scheduledAt, x.captionOverride?.length ? x.captionOverride : null);
}

const siteCaptionsJson = (input: DraftInput) =>
  JSON.stringify(Object.fromEntries(Object.entries(input.siteCaptions ?? {}).filter(([site, text]) => site in POST_SITES && typeof text === "string")));

export function createDraft(db: Db, input: DraftInput): DraftView {
  validate(db, input);
  const id = db.transaction(() => {
    const id = Number(
      db
        .prepare("insert into drafts (caption, title, site_captions, studio_project_id, studio_piece_key) values (?, ?, ?, ?, ?)")
        .run(input.caption, input.title?.trim() || null, siteCaptionsJson(input), input.studio?.projectId ?? null, input.studio?.key ?? null).lastInsertRowid,
    );
    writeParts(db, id, input);
    return id;
  })();
  return getDraft(db, id)!;
}

// Any edit takes the approval away; the targets need approving again.
export function updateDraft(db: Db, id: number, input: DraftInput): DraftView {
  const d = getDraft(db, id);
  if (!d) throw new DraftInputError(`Draft ${id} not found`);
  if (d.targets.some((t) => t.status === "posting" || t.status === "posted" || t.status === "unsure")) throw new DraftLockedError();
  validate(db, input);
  db.transaction(() => {
    db.prepare("update drafts set caption = ?, title = ?, site_captions = ?, status = 'draft', approved_hash = null, approved_at = null, updated_at = ? where id = ?").run(
      input.caption,
      input.title?.trim() || null,
      siteCaptionsJson(input),
      Date.now(),
      id,
    );
    writeParts(db, id, input);
  })();
  return getDraft(db, id)!;
}

// What approval covers: the media bytes in order, the caption, the title, and each live target's account, time and text.
export function contentHash(db: Db, draftId: number): string {
  const d = db.prepare("select caption, title from drafts where id = ?").get(draftId) as { caption: string; title: string | null };
  const targets = db
    .prepare("select id, account_id, scheduled_at, caption_override from draft_targets where draft_id = ? and status != 'canceled' order by id")
    .all(draftId) as any[];
  const body = JSON.stringify({
    media: mediaOf(db, draftId).map((m) => m.sha256),
    caption: d.caption,
    title: d.title,
    targets: targets.map((t) => [t.id, t.account_id, t.scheduled_at, t.caption_override ?? d.caption]),
  });
  return createHash("sha256").update(body).digest("hex");
}

export function draftProblems(db: Db, id: number, now = Date.now()): { targetId: number; problems: string[] }[] {
  const d = getDraft(db, id);
  if (!d) return [];
  const media = mediaOf(db, id);
  const out: { targetId: number; problems: string[] }[] = [];
  if (!d.targets.length) out.push({ targetId: 0, problems: ["Pick at least one account."] });
  for (const t of d.targets) {
    if (t.status === "canceled") continue;
    const problems = checkTarget(t.platform, { caption: t.caption, title: d.title ?? undefined, media });
    if (accountLogin(db, t.accountId)?.status !== "signed_in") problems.push(`Sign in to ${t.handle} on ${POST_SITES[t.platform]} first.`);
    if (t.scheduledAt < now - PAST_TOLERANCE_MS) problems.push("Pick a time in the future.");
    if (problems.length) out.push({ targetId: t.id, problems });
  }
  return out;
}

export function approveDraft(db: Db, id: number): DraftView {
  const problems = draftProblems(db, id);
  if (problems.length) throw new DraftProblemsError(problems);
  db.transaction(() => {
    db.prepare("update draft_targets set status = 'scheduled', error = null where draft_id = ? and status = 'pending'").run(id);
    db.prepare("update drafts set status = 'approved', approved_hash = ?, approved_at = ?, updated_at = ? where id = ?").run(contentHash(db, id), Date.now(), Date.now(), id);
  })();
  return getDraft(db, id)!;
}

// Deletes the draft and its queued posts. A post that's going out, or may have gone out, keeps its draft until it's settled.
export function deleteDraft(db: Db, id: number): void {
  const d = getDraft(db, id);
  if (!d) throw new DraftInputError(`Draft ${id} not found`);
  if (d.targets.some((t) => t.status === "posting" || t.status === "unsure")) throw new DraftLockedError("Part of this draft is posting, or may have posted. Settle that post in the queue first, then delete the draft.");
  db.prepare("delete from drafts where id = ? and user_id = 'local'").run(id);
}

export function cancelTarget(db: Db, targetId: number): void {
  const t = getTarget(db, targetId);
  // An unsure post may have gone out: keep its record until the user says what happened.
  if (!t || ["posting", "posted", "unsure"].includes(t.status)) throw new DraftInputError("This post can't be canceled now");
  db.transaction(() => {
    db.prepare("update draft_targets set status = 'canceled' where id = ?").run(targetId);
    // Canceling changes what's covered; keep an approved draft's fingerprint in step.
    const d = db.prepare("select status from drafts where id = ?").get(t.draftId) as { status: string };
    if (d.status === "approved") db.prepare("update drafts set approved_hash = ? where id = ?").run(contentHash(db, t.draftId), t.draftId);
  })();
}

// A reschedule is the user's own approval of the new time, so the fingerprint is re-stamped.
export function rescheduleTarget(db: Db, targetId: number, at: number): void {
  const t = getTarget(db, targetId);
  if (!t || !["scheduled", "missed", "failed"].includes(t.status)) throw new DraftInputError("Only scheduled, missed or failed posts can be rescheduled");
  const d = db.prepare("select status from drafts where id = ?").get(t.draftId) as { status: string };
  if (d.status !== "approved") throw new DraftInputError("Approve the draft first");
  db.transaction(() => {
    db.prepare("update draft_targets set status = 'scheduled', scheduled_at = ?, error = null, started_at = null, finished_at = null where id = ?").run(at, targetId);
    db.prepare("update drafts set approved_hash = ? where id = ?").run(contentHash(db, t.draftId), t.draftId);
  })();
}

export function markTarget(
  db: Db,
  targetId: number,
  status: TargetStatus,
  fields: { postUrl?: string | null; error?: string | null; screenshotBefore?: string; screenshotAfter?: string; startedAt?: number; finishedAt?: number } = {},
): void {
  db.prepare(
    `update draft_targets set status = ?,
       post_url = coalesce(?, post_url), error = ?,
       screenshot_before = coalesce(?, screenshot_before), screenshot_after = coalesce(?, screenshot_after),
       started_at = coalesce(?, started_at), finished_at = coalesce(?, finished_at)
     where id = ?`,
  ).run(
    status,
    fields.postUrl ?? null,
    fields.error ?? null,
    fields.screenshotBefore ?? null,
    fields.screenshotAfter ?? null,
    fields.startedAt ?? null,
    fields.finishedAt ?? (["posted", "failed"].includes(status) ? Date.now() : null),
    targetId,
  );
}
