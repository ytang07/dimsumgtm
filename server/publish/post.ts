import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { PostAbort, type Connector } from "../connectors/define";
import { accountLogin, setLoginStatus } from "../connectors/logins";
import type { Db } from "../db/client";
import { homeUrlOf } from "../routes/connectors";
import { profilePath, type BrowserPool } from "../runtime/pool";
import { contentHash, draftMedia, getTarget, markTarget, POST_SITES, type TargetView } from "./drafts";

export interface PostDeps {
  db: Db;
  browsers: BrowserPool;
  home: string;
  connectors: Connector[];
  artifactsDir: string;
  notify(message: string): void;
}

const siteName = (t: TargetView) => POST_SITES[t.platform] ?? t.platform;

// A post more than this late is never published on its own; it waits for the user.
export const GRACE_MS = 15 * 60_000;

class PostLate extends PostAbort {}

// Moves a target from scheduled to posting only if nobody else has (a second scheduler on the same data).
export function claimTarget(db: Db, targetId: number): boolean {
  return db.prepare("update draft_targets set status = 'posting', started_at = ? where id = ? and status = 'scheduled'").run(Date.now(), targetId).changes === 1;
}

// Publishes one approved target. Never retries; an error after the final click is "unsure".
export async function postTarget(deps: PostDeps, targetId: number): Promise<TargetView> {
  const { db } = deps;
  const t = getTarget(db, targetId);
  if (!t || t.status !== "scheduled") return t!;
  const draft = db.prepare("select status, approved_hash, title from drafts where id = ?").get(t.draftId) as { status: string; approved_hash: string | null; title: string | null };
  const site = siteName(t);
  const fail = (error: string) => {
    markTarget(db, targetId, "failed", { error });
    deps.notify(`Couldn't post to ${site}: ${error}`);
    return getTarget(db, targetId)!;
  };

  if (draft.status !== "approved") return fail("The draft isn't approved.");
  if (draft.approved_hash !== contentHash(db, t.draftId)) {
    db.transaction(() => {
      db.prepare("update drafts set status = 'draft', approved_hash = null, approved_at = null where id = ?").run(t.draftId);
      db.prepare("update draft_targets set status = 'pending' where draft_id = ? and status = 'scheduled' and id != ?").run(t.draftId, targetId);
    })();
    return fail("Changed after approval. Approve the draft again.");
  }
  const connector = deps.connectors.find((c) => c.id === t.platform && c.publisher);
  if (!connector?.publisher) return fail(`Posting to ${site} isn't available yet.`);
  // Each account posts from its own login's profile; never from another account's.
  const login = accountLogin(db, t.accountId);
  if (!login) return fail("This account's login was removed. Sign in again on the Connectors page.");

  if (!claimTarget(db, targetId)) return getTarget(db, targetId)!;
  let page: Page | undefined;
  let submitted = false;
  const shots: { before?: string; after?: string } = {};
  try {
    page = await deps.browsers.for(profilePath(deps.home, login)).newPage();
    await page.goto(homeUrlOf(connector), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState?.("networkidle", { timeout: 5_000 }).catch(() => {});
    const check = await connector.auth.checkSignedIn(page);
    if (!check.signedIn) {
      setLoginStatus(db, login.id, "signed_out");
      return fail(`Signed out of ${site}. Sign in on the Connectors page.`);
    }
    const acc = db.prepare("select external_id, handle, kind from accounts where id = ?").get(t.accountId) as any;
    const dir = join(deps.artifactsDir, "posts");
    mkdirSync(dir, { recursive: true });
    const result = await connector.publisher.publish({
      page,
      account: { externalId: acc.external_id, handle: acc.handle, kind: acc.kind },
      media: draftMedia(db, t.draftId).map((m) => ({ path: m.path, kind: m.kind, mime: m.mime })),
      caption: t.caption,
      title: draft.title ?? undefined,
      signal: new AbortController().signal,
      // Checked at the last moment, right before the final click: a slow upload or a sleeping Mac can make a post late.
      submitting: () => {
        if (Date.now() > t.scheduledAt + GRACE_MS) throw new PostLate("Too late to post: more than 15 minutes past the scheduled time. Post it now or reschedule it.");
        submitted = true;
      },
      shoot: async (label) => {
        const path = join(dir, `${targetId}-${label}.png`);
        try {
          await page!.screenshot({ path, timeout: 10_000 });
          shots[label] = path;
          return path;
        } catch {
          return undefined;
        }
      },
    });
    markTarget(db, targetId, "posted", {
      postUrl: result.url ?? null,
      error: result.url ? null : "Posted, but the link wasn't found",
      screenshotBefore: shots.before,
      screenshotAfter: shots.after,
    });
    deps.notify(`Posted to ${site} (${t.handle})`);
    return getTarget(db, targetId)!;
  } catch (err) {
    const msg = (err as Error).message.split("\n")[0];
    if (err instanceof PostLate) {
      markTarget(db, targetId, "missed", { error: msg, screenshotBefore: shots.before, finishedAt: Date.now() });
      deps.notify(`Missed a post to ${site}: it ran past its time. Post it now or reschedule it.`);
      return getTarget(db, targetId)!;
    }
    if (submitted && !(err instanceof PostAbort)) {
      markTarget(db, targetId, "unsure", { error: `Not sure it went out: ${msg}`, screenshotBefore: shots.before, screenshotAfter: shots.after, finishedAt: Date.now() });
      deps.notify(`Check ${site}: not sure the post went out`);
      return getTarget(db, targetId)!;
    }
    markTarget(db, targetId, "failed", { error: msg, screenshotBefore: shots.before, screenshotAfter: shots.after });
    deps.notify(`Couldn't post to ${site}: ${msg}`);
    return getTarget(db, targetId)!;
  } finally {
    await page?.close().catch(() => {});
  }
}

// After a restart, a post caught mid-way may or may not have gone out. Never retry it; ask.
export function recoverPosting(db: Db): number {
  return db.prepare("update draft_targets set status = 'unsure', error = 'Agent Hub stopped while posting. Check the site.' where status = 'posting'").run().changes;
}
