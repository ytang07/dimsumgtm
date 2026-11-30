import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Serves the slides' images and brand files to the render browser, which can't read local paths.
export async function serveFiles(files: Map<string, string>): Promise<{ base: string; close(): Promise<void> }> {
  const server = createServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    const key = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname.slice(1));
    const path = files.get(key);
    const size = path ? await stat(path).then((s) => s.size, () => null) : null;
    if (!path || size == null || (req.method !== "GET" && req.method !== "HEAD")) {
      res.statusCode = 404;
      return void res.end();
    }
    res.setHeader("content-type", TYPES[extname(path).toLowerCase()] ?? "application/octet-stream");
    res.setHeader("content-length", size);
    if (req.method === "HEAD") return void res.end();
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
