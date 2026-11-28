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
