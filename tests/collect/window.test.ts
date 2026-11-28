import { describe, expect, it } from "vitest";
import { collectWindow } from "../../server/collect/window";
import { DEFAULT_SETTINGS } from "../../server/config";

const DAY = 86_400_000;
const now = new Date("2026-11-27T12:00:00Z");

describe("collectWindow", () => {
  it("backfills 90 days on the first run", () => {
    const w = collectWindow(null, now, DEFAULT_SETTINGS);
    expect(w).toEqual({ since: new Date(now.getTime() - 90 * DAY), refreshSince: new Date(now.getTime() - 90 * DAY), backfill: true });
  });
  it("collects since the last success and refreshes 30 days after that", () => {
    const last = new Date("2026-11-20T12:00:00Z");
    expect(collectWindow(last, now, DEFAULT_SETTINGS)).toEqual({ since: last, refreshSince: new Date(now.getTime() - 30 * DAY), backfill: false });
  });
});
