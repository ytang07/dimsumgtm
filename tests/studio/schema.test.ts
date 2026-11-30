import { describe, expect, it } from "vitest";
import { tempDb } from "../helpers/db";

describe("studio schema", () => {
  it("creates the studio tables", () => {
    const db = tempDb();
    const names = (db.prepare("select name from sqlite_master where type='table' and name like 'studio_%'").all() as any[]).map((r) => r.name).sort();
    expect(names).toEqual(["studio_assets", "studio_brand", "studio_checkins", "studio_diagrams", "studio_images", "studio_outputs", "studio_passages",
      "studio_project_sources", "studio_projects", "studio_rules", "studio_slides", "studio_sources"]);
  });
  it("refuses a second source with the same origin", () => {
    const db = tempDb();
    const ins = () => db.prepare("insert into studio_sources (kind, origin, status, added_at) values ('blog', 'https://a.example/x', 'ready', 1)").run();
    ins();
    expect(ins).toThrow(/UNIQUE/);
  });
});
