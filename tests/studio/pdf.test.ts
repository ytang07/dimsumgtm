import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readPdf } from "../../studio/library/pdf";
import { ReadError } from "../../studio/library/errors";

async function makePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("Agents That Check");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const draw = (page: any, text: string, y: number, size = 12) => page.drawText(text, { x: 50, y, size, font });
  const p1 = doc.addPage([600, 800]);
  draw(p1, "Agents That Check", 740, 24);
  draw(p1, "Agents can verify their own work before they answer.", 680);
  draw(p1, "This makes them slower but more reliable in practice.", 664);
  draw(p1, "We measured the error rate on a hundred tasks.", 600);
  draw(p1, "Checking cut mistakes by half across every task.", 584);
  draw(p1, "1", 40);
  const p2 = doc.addPage([600, 800]);
  draw(p2, "Figure 1: Error rate by step", 700);
  draw(p2, "The chart shows errors falling after each check.", 684);
  draw(p2, "2", 40);
  return Buffer.from(await doc.save());
}

describe("readPdf", () => {
  it("reads paragraphs, title and a figure page", async () => {
    const r = await readPdf(await makePdf(), "file:abc");
    expect(r.kind).toBe("file");
    expect(r.origin).toBe("file:abc");
    expect(r.title).toBe("Agents That Check");
    expect(r.paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(r.paragraphs.some((p) => p.text.trim() === "1" || p.text.trim() === "2")).toBe(false);
    expect(r.images).toHaveLength(1);
    expect(r.images[0].caption).toMatch(/^Figure 1/);
    expect(r.images[0].bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
  });
  it("rejects bytes that are not a PDF", async () => {
    await expect(readPdf(Buffer.from("not a pdf"), "file:x")).rejects.toThrow("This PDF couldn't be read.");
  });
  it("rejects a PDF with no text", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const err = await readPdf(Buffer.from(await doc.save()), "file:x").catch((e) => e);
    expect(err).toBeInstanceOf(ReadError);
    expect(err.message).toMatch(/no text/i);
  });
});
