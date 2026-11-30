import { createHash } from "node:crypto";
import sharp from "sharp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readUpload } from "../../studio/library/file";
import { ReadError } from "../../studio/library/errors";

describe("readUpload", () => {
  it("splits markdown into sections", async () => {
    const bytes = Buffer.from("# Intro\n\nHello world.\n\n## Method\n\nWe test.");
    const r = await readUpload(bytes, "text/markdown", "notes.md");
    expect(r.kind).toBe("file");
    expect(r.origin).toBe(`file:${createHash("sha256").update(bytes).digest("hex")}`);
    expect(r.title).toBe("Intro");
    expect(r.paragraphs).toEqual([
      { section: "Intro", text: "Hello world." },
      { section: "Method", text: "We test." },
    ]);
  });
  it("titles plain text by file name", async () => {
    const r = await readUpload(Buffer.from("One.\n\nTwo."), "text/plain", "my-notes.txt");
    expect(r.title).toBe("my-notes");
    expect(r.paragraphs.map((p) => p.text)).toEqual(["One.", "Two."]);
  });
  it("turns an image into one captioned image", async () => {
    const jpg = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#0f0" } }).jpeg().toBuffer();
    const r = await readUpload(jpg, "image/jpeg", "chart.jpg");
    expect(r.paragraphs).toEqual([]);
    expect(r.title).toBe("chart.jpg");
    expect(r.images).toHaveLength(1);
    expect(r.images[0].caption).toBe("chart.jpg");
    expect(r.images[0].bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
  });
  it("sends PDFs through the PDF reader", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText("Hello there from a PDF", { x: 50, y: 700, size: 12, font });
    const bytes = Buffer.from(await doc.save());
    const r = await readUpload(bytes, "application/pdf", "a.pdf");
    expect(r.origin).toBe(`file:${createHash("sha256").update(bytes).digest("hex")}`);
    expect(r.paragraphs.length).toBeGreaterThan(0);
  });
  it("rejects unsupported types", async () => {
    await expect(readUpload(Buffer.from("x"), "application/zip", "a.zip")).rejects.toBeInstanceOf(ReadError);
  });
});
