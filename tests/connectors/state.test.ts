import { describe, expect, it } from "vitest";
import { accountsFor, upsertAccounts } from "../../server/connectors/state";
import { tempDb } from "../helpers/db";

describe("upsertAccounts", () => {
  it("adds accounts marked collect: false with collection off, and never changes an existing choice", () => {
    const db = tempDb();
    upsertAccounts(db, "linkedin", [
      { externalId: "yujiantang", handle: "Yujian Tang", kind: "personal" },
      { externalId: "name:OSS4AI", handle: "OSS4AI", kind: "company_page", collect: false },
    ]);
    expect(accountsFor(db, "linkedin").map((a) => [a.handle, a.included])).toEqual([["Yujian Tang", true], ["OSS4AI", false]]);
    db.prepare("update accounts set included = 1 where handle = 'OSS4AI'").run();
    upsertAccounts(db, "linkedin", [{ externalId: "name:OSS4AI", handle: "OSS4AI", kind: "company_page", collect: false }]);
    expect(accountsFor(db, "linkedin")[1].included).toBe(true);
  });
});
