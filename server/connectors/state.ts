import type { Db } from "../db/client";
import type { Connector, DiscoveredAccount, Mode } from "./define";

export interface ConnectorState {
  mode: Mode;
  enabled: boolean;
  status: "signed_in" | "signed_out" | "unknown";
  checkedAt: number | null;
}

export function connectorState(db: Db, c: Connector): ConnectorState {
  const row = db.prepare("select * from connector_settings where connector_id = ?").get(c.id) as any;
  if (!row) return { mode: c.defaultMode, enabled: true, status: "unknown", checkedAt: null };
  return { mode: row.mode, enabled: !!row.enabled, status: row.status, checkedAt: row.checked_at };
}

export function saveConnectorState(db: Db, c: Connector, patch: Partial<ConnectorState>): ConnectorState {
  const next = { ...connectorState(db, c), ...patch };
  db.prepare(
    `insert into connector_settings (connector_id, mode, enabled, status, checked_at) values (?, ?, ?, ?, ?)
     on conflict (connector_id) do update set mode = excluded.mode, enabled = excluded.enabled, status = excluded.status, checked_at = excluded.checked_at`,
  ).run(c.id, next.mode, next.enabled ? 1 : 0, next.status, next.checkedAt);
  return next;
}

export interface AccountRow {
  id: number;
  platform: string;
  externalId: string;
  handle: string;
  kind: DiscoveredAccount["kind"];
  included: boolean;
}

const toAccount = (r: any): AccountRow => ({
  id: r.id,
  platform: r.platform,
  externalId: r.external_id,
  handle: r.handle,
  kind: r.kind,
  included: !!r.included,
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
    `insert into accounts (platform, external_id, handle, kind, included) values (?, ?, ?, ?, ?)
     on conflict (user_id, platform, external_id) do update set handle = excluded.handle, kind = excluded.kind`,
  );
  db.transaction(() => found.forEach((a) => stmt.run(platform, a.externalId, a.handle, a.kind, a.collect === false ? 0 : 1)))();
}

export function discoveredFrom(c: Connector, check: { handle?: string }): DiscoveredAccount[] {
  const handle = check.handle ?? "me";
  return [{ externalId: handle, handle, kind: c.auth.accountKind ?? "personal" }];
}
