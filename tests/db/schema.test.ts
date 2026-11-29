import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../../server/db/client";

describe("openDb", () => {
  it("creates tables, defaults user_id, enforces unique posts, and reopens", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-")), "data.db");
    const db = openDb(path);
    const acc = db
      .prepare("insert into accounts (platform, external_id, handle, kind) values (?, ?, ?, ?)")
      .run("x", "me", "@me", "personal");
    const row = db.prepare("select user_id from accounts where id = ?").get(acc.lastInsertRowid) as { user_id: string };
    expect(row.user_id).toBe("local");
    const ins = db.prepare("insert into posts (account_id, url, external_id, format) values (?, ?, ?, ?)");
    ins.run(acc.lastInsertRowid, "https://x.com/1", "1", "text");
    expect(() => ins.run(acc.lastInsertRowid, "https://x.com/1", "1", "text")).toThrow(/UNIQUE/);
    db.close();
    const again = openDb(path);
    expect((again.prepare("select count(*) n from posts").get() as { n: number }).n).toBe(1);
    again.close();
  });
});

describe("migration 3: logins", () => {
  it("migrates existing data", async () => {
    const Database = (await import("better-sqlite3")).default;
    const { MIGRATIONS } = await import("../../server/db/schema");
    const path = join(mkdtempSync(join(tmpdir(), "ah-")), "data.db");
    const old = new Database(path);
    old.exec(MIGRATIONS[0]);
    old.exec(MIGRATIONS[1]);
    old.pragma("user_version = 2");
    old.prepare("insert into connector_settings (connector_id, mode, enabled, status, checked_at) values ('x', 'browser', 1, 'signed_in', 111)").run();
    old.prepare("insert into connector_settings (connector_id, mode, enabled, status, checked_at) values ('instagram', 'browser', 1, 'signed_out', 222)").run();
    const acc = old.prepare("insert into accounts (platform, external_id, handle, kind) values (?, ?, ?, 'personal')");
    for (const p of ["x", "instagram", "tiktok"]) acc.run(p, `me-${p}`, `@me-${p}`);
    old.close();

    const db = openDb(path);
    const logins = db.prepare("select * from logins order by platform").all() as any[];
    expect(logins.map((l) => [l.platform, l.label, l.profile_dir, l.status, l.checked_at])).toEqual([
      ["instagram", "Login 1", "chrome-profile", "signed_out", 222],
      ["tiktok", "Login 1", "chrome-profile", "unknown", null],
      ["x", "Login 1", "chrome-profile", "signed_in", 111],
    ]);
    const accounts = db.prepare("select a.platform, l.platform lp from accounts a join logins l on l.id = a.login_id").all() as any[];
    expect(accounts).toHaveLength(3);
    for (const a of accounts) expect(a.lp).toBe(a.platform);
    db.close();
  });
});
