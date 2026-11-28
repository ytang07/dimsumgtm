import { describe, expect, it } from "vitest";
import { builtinConnectors } from "../../server/connectors";
import { defineConnector } from "../../server/connectors/define";
import { createPolicy } from "../../server/engine/policy";

const sample = { externalId: "123", handle: "someone", kind: "personal" as const };

describe("built-in connectors", () => {
  it("includes all five sites", () => {
    expect(builtinConnectors.map((c) => c.id).sort()).toEqual(["instagram", "linkedin", "rednote", "tiktok", "x"]);
  });

  for (const c of builtinConnectors) {
    describe(c.name, () => {
      const cap = c.capabilities["analytics.read"];
      it("is valid, read-only, and never types", () => {
        expect(() => defineConnector(c)).not.toThrow();
        expect(cap.access).toBe("read");
        expect(cap.allowTypeInto).toEqual([]);
      });
      it("keeps its own URLs inside its allowlist", () => {
        const policy = createPolicy(c, cap);
        expect(policy.checkUrl(c.auth.loginUrl).ok).toBe(true);
        if (c.auth.homeUrl) expect(policy.checkUrl(c.auth.homeUrl).ok).toBe(true);
        for (const kind of ["personal", "company_page", "creator"] as const) {
          for (const u of cap.startUrls({ ...sample, kind })) expect(policy.checkUrl(u).ok).toBe(true);
        }
      });
      it("tells the model to use record", () => {
        expect(cap.playbook).toContain("record");
      });
    });
  }

  it("LinkedIn company pages start at page analytics", () => {
    const li = builtinConnectors.find((c) => c.id === "linkedin")!;
    expect(li.capabilities["analytics.read"].startUrls({ externalId: "123", handle: "Acme", kind: "company_page" }).join(" ")).toContain("/company/123/admin/analytics/");
    expect(li.auth.listAccounts).toBeTypeOf("function");
  });

  it("X says impressions aren't available", () => {
    const x = builtinConnectors.find((c) => c.id === "x")!;
    expect(x.capabilities["analytics.read"].playbook).toMatch(/impressions (are|is) not available/i);
  });
});

describe("unknown handle", () => {
  it("never builds a profile URL for the placeholder handle", () => {
    for (const id of ["instagram", "x"]) {
      const c = builtinConnectors.find((k) => k.id === id)!;
      const urls = c.capabilities["analytics.read"].startUrls({ externalId: "me", handle: "me", kind: "personal" });
      expect(urls.join(" ")).not.toMatch(/\/me\/?$/);
    }
  });
});
