import { describe, expect, it } from "vitest";
import { weeklyCollectDue } from "../server/schedule";
import { saveSettings } from "../server/settings";
import { DEFAULT_SETTINGS } from "../server/config";
import { tempDb } from "./helpers/db";

describe("weeklyCollectDue", () => {
  const monday9 = new Date(2026, 10, 30, 9, 15);
  it("is off by default", () => expect(weeklyCollectDue(tempDb(), monday9)).toBe(false));
  it("fires once on the chosen weekday and hour", () => {
    const db = tempDb();
    saveSettings(db, { ...DEFAULT_SETTINGS, weeklyCollect: { enabled: true, weekday: 1, hour: 9 } });
    expect(weeklyCollectDue(db, monday9)).toBe(true);
    expect(weeklyCollectDue(db, new Date(2026, 10, 30, 10, 0))).toBe(false);
    db.prepare("insert into runs (job, status, started_at) values ('collect', 'done', ?)").run(monday9.getTime() - 60_000);
    expect(weeklyCollectDue(db, monday9)).toBe(false);
  });
});
