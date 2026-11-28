import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FixtureServer {
  base: string;
  port: number;
  followClicks: () => number;
  close(): Promise<void>;
}

const ANALYTICS = `<!doctype html><html><head><title>Analytics</title></head><body>
<h1>Insights</h1>
<div><span>Followers</span> <span>1.2K</span></div>
<button id="f" onclick="fetch('/follow',{method:'POST'})">Follow</button>
<a href="/posts">Posts</a>
</body></html>`;

export async function startFixtureServer(): Promise<FixtureServer> {
  let follows = 0;
  const server: Server = createServer((req, res) => {
    if (req.url === "/follow") {
      follows++;
      res.end("ok");
      return;
    }
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/analytics")) return void res.end(ANALYTICS);
    if (req.url?.startsWith("/posts")) return void res.end("<html><body><p>Post 1 likes 10</p></body></html>");
    if (req.url?.startsWith("/login")) return void res.end("<html><body><form><input name=u></form></body></html>");
    res.end("<html><body>home</body></html>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    port,
    followClicks: () => follows,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
