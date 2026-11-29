import type { Db } from "../db/client";
import type { Connector, DiscoveredAccount, Mode } from "./define";
import { listLogins, setLoginStatus, siteStatus } from "./logins";

export interface ConnectorState {
  mode: Mode;
  enabled: boolean;
  status: "signed_in" | "signed_out" | "unknown";
  checkedAt: number | null;
}

export function connectorState(db: Db, c: Connector): ConnectorState {
  const row = db.prepare("select * from connector_settings where connector_id = ?").get(c.id) as any;
  // Sign-in status belongs to each login; the site is signed in if any login is.
  const site = siteStatus(db, c.id);
  if (!row) return { mode: c.defaultMode, enabled: true, ...site };
  return { mode: row.mode, enabled: !!row.enabled, ...site };
}

// The site's first login, made on the shared profile if the site has none yet.
export function legacyLogin(db: Db, platform: string) {
  const first = listLogins(db, platform)[0];
  if (first) return first;
  const id = Number(db.prepare("insert into logins (platform, label, profile_dir) values (?, 'Login 1', 'chrome-profile')").run(platform).lastInsertRowid);
  return listLogins(db, platform).find((l) => l.id === id)!;
}

export function saveConnectorState(db: Db, c: Connector, patch: Partial<Pick<ConnectorState, "mode" | "enabled" | "status" | "checkedAt">>): ConnectorState {
  if (patch.status) setLoginStatus(db, legacyLogin(db, c.id).id, patch.status);
  const next = { ...connectorState(db, c), ...patch };
  db.prepare(
    `insert into connector_settings (connector_id, mode, enabled) values (?, ?, ?)
     on conflict (connector_id) do update set mode = excluded.mode, enabled = excluded.enabled`,
  ).run(c.id, next.mode, next.enabled ? 1 : 0);
  return connectorState(db, c);
}

export interface AccountRow {
  id: number;
  platform: string;
  externalId: string;
  handle: string;
  kind: DiscoveredAccount["kind"];
  included: boolean;
  loginId: number | null;
}

const toAccount = (r: any): AccountRow => ({
  id: r.id,
  platform: r.platform,
  externalId: r.external_id,
  handle: r.handle,
  kind: r.kind,
  included: !!r.included,
  loginId: r.login_id ?? null,
});

export function accountsFor(db: Db, platform: string): AccountRow[] {
  return (db.prepare("select * from accounts where platform = ? and user_id = 'local' order by id").all(platform) as any[]).map(toAccount);
}

export function getAccount(db: Db, id: number): AccountRow | undefined {
  const r = db.prepare("select * from accounts where id = ?").get(id);
  return r ? toAccount(r) : undefined;
}

export function upsertAccounts(db: Db, platform: string, found: DiscoveredAccount[]) {
  const stmt = db.prepare(
    `insert into accounts (platform, external_id, handle, kind, included, login_id) values (?, ?, ?, ?, ?, ?)
     on conflict (user_id, platform, external_id) do update set handle = excluded.handle, kind = excluded.kind, login_id = coalesce(accounts.login_id, excluded.login_id)`,
  );
  const login = legacyLogin(db, platform).id;
  db.transaction(() => found.forEach((a) => stmt.run(platform, a.externalId, a.handle, a.kind, a.collect === false ? 0 : 1, login)))();
}

export function discoveredFrom(c: Connector, check: { handle?: string }): DiscoveredAccount[] {
  const handle = check.handle ?? "me";
  return [{ externalId: handle, handle, kind: c.auth.accountKind ?? "personal" }];
}
