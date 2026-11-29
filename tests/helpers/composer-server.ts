import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

export interface FinalClick {
  site: string;
  caption: string;
  count: number;
  author?: string;
}

const dir = join(__dirname, "../fixtures/composers");
const page = (name: string) => readFileSync(join(dir, name), "utf8");

// Serves the fixture composers and records every final Post/Share click.
export async function startComposerServer() {
  const finals: FinalClick[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/final" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        finals.push(JSON.parse(body));
        res.end("ok");
      });
      return;
    }
    if (url.pathname === "/common.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(page("common.js"));
    res.setHeader("content-type", "text/html");
    if (url.pathname === "/compose/post") return void res.end(page("x.html"));
    if (url.pathname === "/feed/") return void res.end(page("linkedin.html"));
    if (url.pathname === "/") return void res.end(page("instagram.html"));
    // Instagram profile grid and post pages, built from what was "shared".
    const ig = finals.filter((f) => f.site === "instagram");
    if (url.pathname === "/oss4/") {
      const links = ig.map((_, i) => `<a href="/oss4/p/POST${ig.length - i}/">p</a>`).join("") + `<a href="/oss4/p/OLD1/">old</a>`;
      return void res.end(`<html><body>${links}</body></html>`);
    }
    const m = /^\/p\/(POST(\d+)|OLD1)\/$/.exec(url.pathname);
    if (m) {
      const caption = m[2] ? ig[Number(m[2]) - 1]?.caption ?? "" : "An older post";
      return void res.end(`<html><head><meta property="og:title" content='OSS on Instagram: "${caption.replace(/'/g, "&#39;")}"'></head><body>post</body></html>`);
    }
    res.statusCode = 404;
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, finals, close: () => new Promise<void>((r) => server.close(() => r())) };
}
