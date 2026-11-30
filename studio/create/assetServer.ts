import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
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

const status = (res: ServerResponse, code: number) => {
  res.statusCode = code;
  res.end();
};

async function handle(files: Map<string, string>, req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader("access-control-allow-origin", "*");
  let key: string;
  try {
    key = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname.slice(1));
  } catch {
    return status(res, 400);
  }
  const path = files.get(key);
  const size = path ? await stat(path).then((s) => s.size, () => null) : null;
  if (!path || size == null || (req.method !== "GET" && req.method !== "HEAD")) return status(res, 404);
  res.setHeader("content-type", TYPES[extname(path).toLowerCase()] ?? "application/octet-stream");
  res.setHeader("content-length", size);
  if (req.method === "HEAD") return void res.end();
  createReadStream(path)
    .on("error", () => res.destroy())
    .pipe(res);
}

// Serves the slides' images and brand files to the render browser, which can't read local paths.
export async function serveFiles(files: Map<string, string>): Promise<{ base: string; close(): Promise<void> }> {
  // A rejected handler would be an unhandled rejection that takes the whole process down.
  const server = createServer((req, res) =>
    void handle(files, req, res).catch(() => (res.headersSent ? res.destroy() : status(res, 500))),
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
