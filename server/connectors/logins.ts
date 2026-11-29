import type { Db } from "../db/client";
import type { DiscoveredAccount } from "./define";

export type LoginStatus = "signed_in" | "signed_out" | "unknown";

// One site plus one Chrome profile, signed in to one person's session.
export interface Login {
  id: number;
  platform: string;
  label: string;
  // Relative to the Agent Hub home.
  profileDir: string;
  status: LoginStatus;
  checkedAt: number | null;
}

const toLogin = (r: any): Login => ({ id: r.id, platform: r.platform, label: r.label, profileDir: r.profile_dir, status: r.status, checkedAt: r.checked_at });

export function listLogins(db: Db, platform?: string): Login[] {
  const rows = platform
    ? db.prepare("select * from logins where user_id = 'local' and platform = ? order by id").all(platform)
    : db.prepare("select * from logins where user_id = 'local' order by id").all();
  return (rows as any[]).map(toLogin);
}

export function getLogin(db: Db, id: number): Login | undefined {
  const r = db.prepare("select * from logins where id = ? and user_id = 'local'").get(id);
  return r ? toLogin(r) : undefined;
}

const labelNumber = (label: string) => Number(/^Login (\d+)$/.exec(label)?.[1] ?? 0);

export function createLogin(db: Db, platform: string): Login {
  return db.transaction(() => {
    const n = Math.max(0, ...listLogins(db, platform).map((l) => labelNumber(l.label))) + 1;
    const id = Number(db.prepare("insert into logins (platform, label, profile_dir) values (?, ?, '')").run(platform, `Login ${n}`).lastInsertRowid);
    db.prepare("update logins set profile_dir = ? where id = ?").run(`profiles/${platform}-${id}`, id);
    return getLogin(db, id)!;
  })();
}

export function setLoginStatus(db: Db, id: number, status: LoginStatus): Login {
  db.prepare("update logins set status = ?, checked_at = ? where id = ?").run(status, Date.now(), id);
  return getLogin(db, id)!;
}

// Accounts keep their history but lose their login. `shared`: another login still uses the profile.
export function removeLogin(db: Db, id: number): { profileDir: string; shared: boolean } | undefined {
  const l = getLogin(db, id);
  if (!l) return undefined;
  return db.transaction(() => {
    db.prepare("update accounts set login_id = null where login_id = ?").run(id);
    db.prepare("delete from logins where id = ?").run(id);
    const others = (db.prepare("select count(*) n from logins where profile_dir = ?").get(l.profileDir) as { n: number }).n;
    return { profileDir: l.profileDir, shared: others > 0 };
  })();
}

// Attaches what a check found. An account another existing login already has is left with that login.
export function attachAccounts(db: Db, login: Login, found: DiscoveredAccount[]): { attached: number[]; taken: { handle: string; otherLabel: string }[] } {
  const out = { attached: [] as number[], taken: [] as { handle: string; otherLabel: string }[] };
  db.transaction(() => {
    for (const a of found) {
      const row = db
        .prepare("select a.id, a.login_id, l.label from accounts a left join logins l on l.id = a.login_id where a.user_id = 'local' and a.platform = ? and a.external_id = ?")
        .get(login.platform, a.externalId) as { id: number; login_id: number | null; label: string | null } | undefined;
      if (row && row.login_id != null && row.login_id !== login.id && row.label != null) {
        out.taken.push({ handle: a.handle, otherLabel: row.label });
        continue;
      }
      if (row) {
        db.prepare("update accounts set handle = ?, kind = ?, login_id = ? where id = ?").run(a.handle, a.kind, login.id, row.id);
        out.attached.push(row.id);
      } else {
        const id = db
          .prepare("insert into accounts (platform, external_id, handle, kind, included, login_id) values (?, ?, ?, ?, ?, ?)")
          .run(login.platform, a.externalId, a.handle, a.kind, a.collect === false ? 0 : 1, login.id).lastInsertRowid;
        out.attached.push(Number(id));
      }
    }
  })();
  return out;
}

export function accountLogin(db: Db, accountId: number): Login | undefined {
  const r = db.prepare("select l.* from accounts a join logins l on l.id = a.login_id where a.id = ?").get(accountId);
  return r ? toLogin(r) : undefined;
}

export function siteStatus(db: Db, platform: string): { status: LoginStatus; checkedAt: number | null } {
  const ls = listLogins(db, platform);
  const status: LoginStatus = ls.some((l) => l.status === "signed_in") ? "signed_in" : ls.some((l) => l.status === "signed_out") ? "signed_out" : "unknown";
  const times = ls.map((l) => l.checkedAt).filter((t): t is number => t != null);
  return { status, checkedAt: times.length ? Math.max(...times) : null };
}
