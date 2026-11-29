import { getTarget, markTarget, POST_SITES, rescheduleTarget, type TargetView } from "./drafts";
import { postTarget, type PostDeps } from "./post";

export const GRACE_MS = 15 * 60_000;
export const AWAKE_WINDOW_MS = 60 * 60_000;
export const TICK_MS = 30_000;

export interface SchedulerDeps extends PostDeps {
  keepAwake(on: boolean): void;
  post?: (deps: PostDeps, targetId: number) => Promise<TargetView>;
}

const busy = new WeakSet<object>();

const DUE = `select t.id, t.scheduled_at from draft_targets t join drafts d on d.id = t.draft_id
  where t.status = 'scheduled' and d.status = 'approved' and t.user_id = 'local'`;

// One pass: late posts become missed (never posted late), due posts go out one at a time, oldest first.
export async function tick(deps: SchedulerDeps, now = Date.now()): Promise<{ posted: number[]; missed: number[] }> {
  const { db } = deps;
  const out = { posted: [] as number[], missed: [] as number[] };
  if (busy.has(deps)) return out;
  busy.add(deps);
  try {
    const late = db.prepare(`${DUE} and t.scheduled_at < ? order by t.scheduled_at`).all(now - GRACE_MS) as { id: number }[];
    for (const { id } of late) {
      markTarget(db, id, "missed", { error: "Agent Hub wasn't running at the scheduled time" });
      const t = getTarget(db, id)!;
      deps.notify(`Missed a post to ${POST_SITES[t.platform]} at ${new Date(t.scheduledAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Post it now or reschedule it on the Publish page.`);
      out.missed.push(id);
    }
    const due = db.prepare(`${DUE} and t.scheduled_at <= ? order by t.scheduled_at, t.id`).all(now) as { id: number }[];
    for (const { id } of due) {
      await (deps.post ?? postTarget)(deps, id);
      out.posted.push(id);
    }
    const next = db.prepare(`${DUE} and t.scheduled_at > ? order by t.scheduled_at limit 1`).get(now) as { scheduled_at: number } | undefined;
    deps.keepAwake(!!next && next.scheduled_at - now <= AWAKE_WINDOW_MS);
    return out;
  } finally {
    busy.delete(deps);
  }
}

export async function postNow(deps: SchedulerDeps, targetId: number): Promise<void> {
  rescheduleTarget(deps.db, targetId, Date.now());
  await tick(deps, Date.now());
}

export function startScheduler(deps: SchedulerDeps): () => void {
  const run = () => void tick(deps).catch((err) => console.error("scheduler:", (err as Error).message));
  run();
  const t = setInterval(run, TICK_MS);
  t.unref();
  return () => {
    clearInterval(t);
    deps.keepAwake(false);
  };
}
