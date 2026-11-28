import { describe, expect, it } from "vitest";
import { defineConnector } from "../../server/connectors/define";
import { testConnector } from "../helpers/connector";

describe("defineConnector", () => {
  it("accepts a valid connector", () => {
    expect(defineConnector(testConnector()).id).toBe("test");
  });
  it("throws when defaultMode is not in modes", () => {
    expect(() => defineConnector({ ...testConnector(), modes: ["browser"], defaultMode: "desktop" })).toThrow(/defaultMode/);
  });
  it("throws on empty domains", () => {
    expect(() => defineConnector({ ...testConnector(), domains: [] })).toThrow(/domains/);
  });
});
