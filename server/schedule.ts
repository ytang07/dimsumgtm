import type { Db } from "./db/client";
import { listModels } from "./providers/registry";
import { getSettings } from "./settings";

// Returns true when the weekly collect should start now: enabled, matching weekday and hour, and none has started today.
export function weeklyCollectDue(db: Db, now = new Date()): boolean {
  const s = getSettings(db).weeklyCollect;
  if (!s.enabled || now.getDay() !== s.weekday || now.getHours() !== s.hour) return false;
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ran = db.prepare("select 1 from runs where job = 'collect' and started_at >= ? limit 1").get(startOfDay);
  return !ran;
}

export function defaultModelId(db: Db): number | null {
  return listModels(db)[0]?.id ?? null;
}
