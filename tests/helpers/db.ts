import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../../server/db/client";

export const tempDb = () => openDb(join(mkdtempSync(join(tmpdir(), "ah-")), "d.db"));

// A login on its own profile (profiles/<platform>-<id>), signed in unless told otherwise.
export function addLogin(db: ReturnType<typeof tempDb>, platform = "x", status = "signed_in", profileDir?: string) {
  const id = Number(db.prepare("insert into logins (platform, label, profile_dir, status) values (?, 'Login 1', '', ?)").run(platform, status).lastInsertRowid);
  const n = (db.prepare("select count(*) n from logins where platform = ?").get(platform) as { n: number }).n;
  db.prepare("update logins set label = ?, profile_dir = ? where id = ?").run(`Login ${n}`, profileDir ?? `profiles/${platform}-${id}`, id);
  return id;
}

// Attaches to the given login, or the platform's first login if there is one.
export function addAccount(db: ReturnType<typeof tempDb>, platform = "x", externalId = "me", kind = "personal", loginId?: number | null) {
  const login = loginId !== undefined ? loginId : ((db.prepare("select id from logins where platform = ? order by id").get(platform) as { id: number } | undefined)?.id ?? null);
  return Number(
    db.prepare("insert into accounts (platform, external_id, handle, kind, login_id) values (?, ?, ?, ?, ?)").run(platform, externalId, `@${externalId}`, kind, login)
      .lastInsertRowid,
  );
}
