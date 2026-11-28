import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../../server/db/client";

export const tempDb = () => openDb(join(mkdtempSync(join(tmpdir(), "ah-")), "d.db"));

export function addAccount(db: ReturnType<typeof tempDb>, platform = "x", externalId = "me", kind = "personal") {
  return Number(
    db.prepare("insert into accounts (platform, external_id, handle, kind) values (?, ?, ?, ?)").run(platform, externalId, `@${externalId}`, kind)
      .lastInsertRowid,
  );
}
