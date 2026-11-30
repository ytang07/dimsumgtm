import { describe, expect, it } from "vitest";
import { uploadMime } from "../../studio/upload";
import { uploadType } from "../../web/api";

describe("upload types from file names", () => {
  it.each([
    [{ name: "notes.md", type: "" }, "text/markdown"],
    [{ name: "notes.markdown", type: "text/x-markdown" }, "text/markdown"],
    [{ name: "a.txt", type: "" }, "text/plain"],
    [{ name: "Font.TTF", type: "application/x-font-ttf" }, "font/ttf"],
    [{ name: "f.otf", type: "" }, "font/otf"],
    [{ name: "f.woff2", type: "application/octet-stream" }, "font/woff2"],
    [{ name: "paper.pdf", type: "application/pdf" }, "application/pdf"],
    [{ name: "x.zip", type: "" }, "application/octet-stream"],
  ])("the client sends %o as %s", (file, mime) => expect(uploadType(file)).toBe(mime));

  it("the server trusts a specific type and uses the name for a generic one", () => {
    expect(uploadMime("text/markdown; charset=utf-8", "x.txt")).toBe("text/markdown");
    expect(uploadMime("application/octet-stream", "notes.md")).toBe("text/markdown");
    expect(uploadMime("application/x-font-ttf", "font.ttf")).toBe("font/ttf");
    expect(uploadMime("application/octet-stream", "x.zip")).toBe("application/octet-stream");
    expect(uploadMime(undefined, "x.otf")).toBe("font/otf");
  });
});
