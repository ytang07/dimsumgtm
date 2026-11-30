import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { GenerateRequest, ModelProvider } from "../../server/providers/types";
import { getProject, recoverStudio, setState } from "../../studio/create/projects";
import { getSource } from "../../studio/library/store";
import { reviewSlides } from "../../studio/create/review";
import { whenIdle } from "../../studio/create/runner";
import { DEFAULT_KIT, saveBrand } from "../../studio/style/store";
import type { Slide } from "../../studio/types";
import { call } from "../helpers/scripted-provider";
import { finalRenders, NO_FIT, PNG, raw, reqsFor, revise, router, setup, textOf, withN, passageIdsIn, pad } from "./helpers";

describe("render, self-review and check-in 3", () => {
  it("fixes a slide that doesn't fit, re-rendering only that slide, and opens check-in 3", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 31%.")] },
      { fit: (_i, n, k) => (k === 1 && n === 2 ? { overflow: ["body"], shrunk: ["body"], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(finalRenders(t.stub.calls)).toEqual([["carousel-4x5", [1, 2, 3, 4]], ["carousel-4x5", [2]]]);
    const revisions = reqsFor(t.provider, "revise_slides");
    expect(revisions).toHaveLength(1);
    expect(textOf(revisions[0])).toContain("Change only slide 2;");
    expect(textOf(revisions[0])).toContain("Slide 2: Text doesn't fit: body");
    expect(p.slides.map((s: Slide) => s.changedInReview)).toEqual([false, true, false, false]);
    expect(p.slides[1].slots.body).toBe("Errors fell 31%.");
    expect(p.slides.flatMap((s: Slide) => s.issues)).toEqual(["No logo uploaded", "No headshot uploaded"]);
    // Only reported: nothing a revision could fix.
    expect(textOf(revisions[0])).not.toContain("No headshot uploaded");
    // A review after the fix checks the new render: one before, one after.
    expect(reqsFor(t.provider, "review_slides")).toHaveLength(2);
  });

  it("stops after 2 fix rounds and leaves what still doesn't fit for check-in 3", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 31% across 12,000 runs.")] },
      { fit: (_i, n) => (n === 2 ? { overflow: ["body"], shrunk: ["body"], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(2);
    expect(p.slides[1].issues).toContain("Text doesn't fit: body");
  });

  it("keeps the old slide when the fix is refused, showing the problem at check-in 3", async () => {
    const t = await setup(
      { revise_slides: [[call("revise_slides", { slides: [] })]] },
      { fit: (_i, n) => (n === 2 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(2); // one call plus its retry
    expect(p.slides[1]).toMatchObject({ changedInReview: false, issues: ["Text doesn't fit: body"] });
    expect(p.slides[1].slots.body).toBe(raw([])[1].slots.body);
  });

  it("keeps a fix that breaks a claim's trace, and asks for a source check", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 45%.")] },
      { fit: (_i, n, k) => (k === 1 && n === 2 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides[1]).toMatchObject({ changedInReview: true, issues: ["Changed in review; check the source"] });
    expect(p.slides[1].claims[0].status).toBe("flagged");
  });

  it("writes a PNG per slide for each preset, and a PDF only where the preset has one", async () => {
    const t = await setup({}, { presets: ["carousel-4x5", "landscape"] });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    const outs = p.outputs.filter((o: any) => (o.kind === "png" || o.kind === "pdf") && o.format === "carousel").map((o: any) => [o.preset, o.kind, o.slideN]);
    expect(outs).toEqual([
      ["carousel-4x5", "pdf", null], ["carousel-4x5", "png", 1], ["carousel-4x5", "png", 2], ["carousel-4x5", "png", 3], ["carousel-4x5", "png", 4],
      ["landscape", "png", 1], ["landscape", "png", 2], ["landscape", "png", 3], ["landscape", "png", 4],
    ]);
    const pdf = p.outputs.find((o: any) => o.kind === "pdf");
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${pdf.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("fails in rendering when the renderer throws, and Retry resumes the render", async () => {
    const t = await setup({});
    t.stub.fail.message = "font failed to load";
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "rendering", error: "font failed to load" });
    t.stub.fail.message = "";
    expect((await t.post("/finish")).statusCode).toBe(409);
    const retry = await t.post("/retry");
    expect(retry.statusCode).toBe(200);
    await whenIdle(t.id);
    expect((await t.get()).state).toBe("review");
    expect((await t.post("/retry")).statusCode).toBe(409);
  });

  it("skips the visual check for a model without vision, keeping the text-fit check", async () => {
    const t = await setup({}, { vision: false, fit: (_i, n) => (n === 3 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "review_slides")).toHaveLength(0);
    expect(p.slides[0].issues).toEqual(["No logo uploaded", "No headshot uploaded", "Visual check skipped: this model can't see images"]);
    expect(p.slides[2].issues).toEqual(["Text doesn't fit: body"]);
  });

  it("keeps going when the visual check throws, noting that it was skipped", async () => {
    const t = await setup({ review_slides: [() => { throw new Error("Provider overloaded"); }] });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides[0].issues).toEqual(["No logo uploaded", "No headshot uploaded", "Visual check skipped: Provider overloaded"]);
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(0);
  });

  it("leaves the existing PNGs untouched when a redo fails on a later preset", async () => {
    const t = await setup({ revise_slides: [revise(3, "Loops win.")] }, { presets: ["carousel-4x5", "square"] });
    await t.approve();
    const pngs = (await t.get()).outputs.filter((o: any) => o.kind === "png");
    const paths = t.db.prepare("select path from studio_outputs where project_id = ? and kind = 'png' order by id").all(t.id).map((r: any) => r.path as string);
    const before = paths.map((f) => readFileSync(f));
    t.deps.render = async (input) => {
      if (input.preset === "square") throw new Error("font failed to load");
      mkdirSync(input.outDir, { recursive: true });
      return input.slides.map((s) => {
        const path = join(input.outDir, `${input.preset}-${s.n}.png`);
        writeFileSync(path, "half-finished redo");
        return { n: s.n, path, fit: NO_FIT };
      });
    };
    const res = await t.post("/slides/3/redo", { comment: "Make slide 3 punchier." });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(pngs).toHaveLength(8);
    expect(paths.map((f) => readFileSync(f))).toEqual(before);
    expect(readdirSync(join(t.config.studioDir, "projects", String(t.id))).sort()).toEqual(["out", "previews"]);
  });

  it("on boot, marks interrupted projects and sources as failed", async () => {
    const t = await setup({});
    setState(t.db, t.id, "rendering", { progress: "Rendering slides" });
    t.db.prepare("update studio_sources set status = 'reading' where id = ?").run(t.source.id);
    expect(recoverStudio(t.db)).toBe(1);
    expect(getProject(t.db, t.id)).toMatchObject({ state: "failed", failedFrom: "rendering", error: "Agent Hub stopped while this was running. Press Retry." });
    expect(getSource(t.db, t.source.id)).toMatchObject({ status: "failed", error: "Agent Hub stopped while reading this. Press Refresh." });
  });

  it("downloads every PNG and PDF as one zip", async () => {
    const t = await setup({}, { formats: { carousel: true, infographic: false, diagram: false } });
    await t.approve();
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/download` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="evals-a-field-guide.zip"');
    const files = Object.keys(unzipSync(new Uint8Array(res.rawPayload))).sort();
    expect(files).toEqual(["carousel-4x5.pdf", "carousel-4x5/01.png", "carousel-4x5/02.png", "carousel-4x5/03.png", "carousel-4x5/04.png"]);
  });

  it("redoes one slide from a comment, re-renders it for every preset and rebuilds the PDF", async () => {
    const t = await setup(
      {
        extract_rules: [[call("extract_rules", { pieceOnly: "Make slide 3 punchier.", always: [], settings: {} })]],
        revise_slides: [revise(3, "Loops win.")],
      },
      { presets: ["carousel-4x5", "square"] },
    );
    await t.approve();
    const before = (await t.get()).outputs.find((o: any) => o.preset === "square" && o.kind === "pdf");
    const res = await t.post("/slides/3/redo", { comment: "Make slide 3 punchier." });
    expect(res.statusCode).toBe(200);
    expect(textOf(reqsFor(t.provider, "revise_slides")[0])).toContain("Change only slide 3;");
    expect(finalRenders(t.stub.calls).slice(2)).toEqual([["carousel-4x5", [3]], ["square", [3]]]);
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides.map((s: Slide) => s.slots.body ?? null)).toEqual([null, raw([])[1].slots.body, "Loops win.", null]);
    const after = p.outputs.find((o: any) => o.preset === "square" && o.kind === "pdf");
    expect(after.createdAt).toBeGreaterThanOrEqual(before.createdAt);
    expect(p.outputs.filter((o: any) => o.kind === "pdf" && o.format === "carousel")).toHaveLength(2);
    expect(t.db.prepare("select checkin, comment from studio_checkins where project_id = ? and checkin = 3").all(t.id)).toEqual([{ checkin: 3, comment: "Make slide 3 punchier." }]);
  });

  it("branches into a new project with the same sources, model and presets", async () => {
    const t = await setup({}, { presets: ["square"], formats: { carousel: true, infographic: false, diagram: false } });
    await t.approve();
    const res = await t.post("/branch");
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b).toMatchObject({ title: "Evals: a field guide! (branch)", sourceIds: [t.source.id], modelId: t.model.id, presets: ["square"], formats: { carousel: true, infographic: false, diagram: false }, state: "reading" });
    await whenIdle(b.id);
    expect(getProject(t.db, b.id)!.state).toBe("angles");
  });

  it("re-renders on request and finishes", async () => {
    const t = await setup({}, { formats: { carousel: true, infographic: false, diagram: false } });
    await t.approve();
    expect((await t.post("/rerender", { presets: ["square"] })).statusCode).toBe(200);
    await whenIdle(t.id);
    const p = await t.get();
    expect(p).toMatchObject({ state: "review", presets: ["square"] });
    expect(p.outputs.filter((o: any) => o.kind !== "preview").every((o: any) => o.preset === "square")).toBe(true);
    expect((await t.post("/finish")).statusCode).toBe(200);
    expect((await t.get()).state).toBe("done");
    expect((await t.post("/slides/2/redo", { comment: "x" })).statusCode).toBe(409);
  });
});

describe("reviewSlides", () => {
  it("lists deterministic problems first, then the model's, dropping unknown slides; images go at 540 px", async () => {
    const provider = router({ review_slides: [[call("review_slides", { problems: [{ n: 2, issue: "Heading is grey on grey" }, { n: 9, issue: "ghost" }] })]] });
    const dir = mkdtempSync(join(tmpdir(), "ah-"));
    const slides = withN(raw([])).map((s): Slide => ({ ...s, layout: s.layout as Slide["layout"], figureImageId: null, take: null, claims: [], issues: [], changedInReview: false }));
    const pngs = slides.map((s) => {
      const path = join(dir, `${s.n}.png`);
      writeFileSync(path, PNG);
      return { n: s.n, path, fit: s.n === 3 ? { overflow: ["heading", "body"], shrunk: [], figureTooSmall: true, contentShare: null } : NO_FIT };
    });
    const problems = await reviewSlides(provider, slides, pngs, [{ id: 1, text: "No emoji.", status: "active", replacedBy: null, projectId: null, checkin: null, createdAt: 0 }], DEFAULT_KIT);
    expect(problems).toEqual([
      { n: 1, issue: "No logo uploaded" },
      { n: 1, issue: "No headshot uploaded" },
      { n: 3, issue: "Text doesn't fit: heading, body" },
      { n: 3, issue: "Figure too small to read" },
      { n: 2, issue: "Heading is grey on grey" },
    ]);
    const req = provider.requests[0];
    expect(req.forceTool).toBe("review_slides");
    expect(textOf(req)).toContain("No emoji.");
    const images = req.messages.flatMap((m) => (m.role === "user" ? m.content : [])).filter((c) => c.type === "image");
    expect(images).toHaveLength(4);
    const meta = await sharp(Buffer.from((images[0] as any).base64, "base64")).metadata();
    expect(meta.width).toBe(540);
  });
});

describe("the take rule on comparisons", () => {
  const compare = (ids: number[], take: string | null) => {
    const s = raw(ids);
    s[2] = { layout: "comparison", slots: { heading: "Two runs", left: { label: "Before", text: "31% errors" }, right: { label: "After", text: "12,000 runs" } }, claims: [{ text: "Errors fell 31% across 12,000 runs", kind: "comparison", passageIds: ids }], ...(take ? { take } : {}) } as any;
    return s;
  };
  it("asks for a take when a comparison leaves room at any size, and the fix adds one", async () => {
    const t = await setup(
      {
        write_script: [(req) => [call("write_script", { slides: compare(passageIdsIn(req), null) })]],
        revise_slides: [(req) => [call("revise_slides", { slides: withN(compare(passageIdsIn(req), "Scale is what made the loop pay off.") as any) })]],
      },
      {
        presets: ["carousel-4x5", "carousel-3x4"],
        fit: (input, n) => (n === 3 ? { ...NO_FIT, contentShare: input.preset === "carousel-3x4" && !input.slides.find((s) => s.n === 3)?.take ? 0.4 : 0.7 } : NO_FIT),
      },
    );
    await t.approve();
    const p = await t.get();
    const revision = reqsFor(t.provider, "revise_slides");
    expect(revision).toHaveLength(1);
    expect(textOf(revision[0])).toContain("Comparison leaves room: add My take");
    expect(p.slides[2].take).toBe("Scale is what made the loop pay off.");
    expect(p.slides[2].issues).toEqual([]);
  });

  it("leaves a comparison that fills the card alone", async () => {
    const t = await setup(
      { write_script: [(req) => [call("write_script", { slides: compare(passageIdsIn(req), null) })]] },
      { fit: (_i, n) => (n === 3 ? { ...NO_FIT, contentShare: 0.75 } : NO_FIT) },
    );
    await t.approve();
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(0);
  });
});

describe("re-rendering at other sizes", () => {
  it("refuses sizes that leave a ticked format with nothing to render at", async () => {
    const t = await setup({});
    await t.approve();
    const res = await t.post("/rerender", { presets: ["square"] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Infographic needs a size that serves it.");
  });
});
