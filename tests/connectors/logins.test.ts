import { describe, expect, it } from "vitest";
import { accountLogin, attachAccounts, createLogin, getLogin, listLogins, removeLogin, setLoginStatus, siteStatus } from "../../server/connectors/logins";
import { accountsFor } from "../../server/connectors/state";
import { tempDb } from "../helpers/db";

const me = (h: string) => ({ externalId: h, handle: h, kind: "personal" as const });

describe("logins", () => {
  it("createLogin numbers from the highest", () => {
    const db = tempDb();
    const a = createLogin(db, "x");
    const b = createLogin(db, "x");
    expect([a.label, a.profileDir]).toEqual(["Login 1", `profiles/x-${a.id}`]);
    expect(b.label).toBe("Login 2");
    removeLogin(db, a.id);
    expect(createLogin(db, "x").label).toBe("Login 3");
    expect(createLogin(db, "instagram").label).toBe("Login 1");
    expect(listLogins(db, "x").map((l) => l.label)).toEqual(["Login 2", "Login 3"]);
  });

  it("attachAccounts refuses an account another login has", () => {
    const db = tempDb();
    const a = createLogin(db, "x");
    const b = createLogin(db, "x");
    attachAccounts(db, a, [me("@a")]);
    const out = attachAccounts(db, b, [me("@a"), me("@b")]);
    const accs = accountsFor(db, "x");
    expect(out.attached).toEqual([accs.find((x) => x.handle === "@b")!.id]);
    expect(out.taken).toEqual([{ handle: "@a", otherLabel: "Login 1" }]);
    expect(accs.find((x) => x.handle === "@a")!.loginId).toBe(a.id);
    expect(accountLogin(db, accs.find((x) => x.handle === "@b")!.id)!.id).toBe(b.id);
  });

  it("attachAccounts takes back an account whose login was removed", () => {
    const db = tempDb();
    const a = createLogin(db, "x");
    const b = createLogin(db, "x");
    attachAccounts(db, a, [me("@a")]);
    removeLogin(db, a.id);
    expect(accountsFor(db, "x")[0].loginId).toBeNull();
    expect(attachAccounts(db, b, [me("@a")]).taken).toEqual([]);
    expect(accountsFor(db, "x")[0].loginId).toBe(b.id);
  });

  it("removeLogin reports a shared dir", () => {
    const db = tempDb();
    const ins = db.prepare("insert into logins (platform, label, profile_dir) values (?, 'Login 1', 'chrome-profile')");
    const x = Number(ins.run("x").lastInsertRowid);
    const ig = Number(ins.run("instagram").lastInsertRowid);
    expect(removeLogin(db, x)).toEqual({ profileDir: "chrome-profile", shared: true });
    expect(removeLogin(db, ig)).toEqual({ profileDir: "chrome-profile", shared: false });
    expect(getLogin(db, x)).toBeUndefined();
    expect(removeLogin(db, 999)).toBeUndefined();
  });

  it("siteStatus", () => {
    const db = tempDb();
    expect(siteStatus(db, "x")).toEqual({ status: "unknown", checkedAt: null });
    const a = createLogin(db, "x");
    const b = createLogin(db, "x");
    setLoginStatus(db, a.id, "signed_out");
    expect(siteStatus(db, "x").status).toBe("signed_out");
    const later = setLoginStatus(db, b.id, "signed_in");
    expect(siteStatus(db, "x")).toEqual({ status: "signed_in", checkedAt: later.checkedAt });
  });

  it("new accounts from a page list keep collect false, and an existing choice stays", () => {
    const db = tempDb();
    const l = createLogin(db, "linkedin");
    attachAccounts(db, l, [me("Yujian"), { externalId: "name:OSS4AI", handle: "OSS4AI", kind: "company_page", collect: false }]);
    expect(accountsFor(db, "linkedin").map((a) => [a.handle, a.included])).toEqual([["Yujian", true], ["OSS4AI", false]]);
    db.prepare("update accounts set included = 1 where handle = 'OSS4AI'").run();
    attachAccounts(db, l, [{ externalId: "name:OSS4AI", handle: "OSS4AI", kind: "company_page", collect: false }]);
    expect(accountsFor(db, "linkedin")[1].included).toBe(true);
  });
});
