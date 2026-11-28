import type { Settings } from "../config";

const DAY = 86_400_000;

export function collectWindow(lastSuccessAt: Date | null, now: Date, s: Pick<Settings, "backfillDays" | "refreshDays">) {
  if (!lastSuccessAt) {
    const since = new Date(now.getTime() - s.backfillDays * DAY);
    return { since, refreshSince: since, backfill: true };
  }
  return { since: lastSuccessAt, refreshSince: new Date(now.getTime() - s.refreshDays * DAY), backfill: false };
}
