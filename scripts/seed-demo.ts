// Fills a separate data folder with made-up posts so the UI can be tried without signing in anywhere.
// Usage: AGENT_HUB_HOME=/tmp/agent-hub-demo npx tsx scripts/seed-demo.ts
import { loadConfig } from "../server/config";
import { openDb } from "../server/db/client";

const config = loadConfig();
if (!process.env.AGENT_HUB_HOME) {
  console.error("Set AGENT_HUB_HOME to a demo folder so your real data isn't touched.");
  process.exit(1);
}
const db = openDb(config.dbPath);
const DAY = 86_400_000;
const now = Date.now();

const account = (platform: string, ext: string, handle: string, kind: string) =>
  Number(db.prepare("insert or ignore into accounts (platform, external_id, handle, kind) values (?, ?, ?, ?)").run(platform, ext, handle, kind).lastInsertRowid ||
    (db.prepare("select id from accounts where platform = ? and external_id = ?").get(platform, ext) as any).id);
const topic = (name: string, status = "active") =>
  Number(db.prepare("insert or ignore into topics (name, status) values (?, ?)").run(name, status).lastInsertRowid ||
    (db.prepare("select id from topics where name = ?").get(name) as any).id);

const accounts = [
  account("linkedin", "demo-me", "Demo Person", "personal"),
  account("linkedin", "1234", "Demo Company", "company_page"),
  account("x", "demo", "demo", "personal"),
  account("instagram", "demo", "demo", "creator"),
];
const topics = { agents: topic("AI agents"), hiring: topic("hiring"), events: topic("events") };
topic("open source", "suggested");

const texts = [
  ["Shipped a small agent that reads my analytics so I don't have to", ["agents"]],
  ["We're hiring two engineers to work on evaluation tooling", ["hiring"]],
  ["Slides from last week's meetup on agent safety", ["agents", "events"]],
  ["Three things I learned running an engineering offsite", ["events"]],
  ["Why we open sourced our prompt test harness", []],
  ["Notes on browser agents and rate limits", ["agents"]],
] as const;

const run = Number(db.prepare("insert into runs (job, status, started_at, finished_at) values ('collect', 'done', ?, ?)").run(now - DAY, now - DAY + 60_000).lastInsertRowid);
let n = 0;
for (const acc of accounts) {
  db.prepare("insert into account_snapshots (account_id, run_id, captured_at, followers) values (?, ?, ?, ?)").run(acc, run, now - 8 * DAY, 1000 + acc * 300);
  db.prepare("insert into account_snapshots (account_id, run_id, captured_at, followers) values (?, ?, ?, ?)").run(acc, run, now - DAY, 1000 + acc * 300 + 25 * acc);
  for (let i = 0; i < 5; i++) {
    const [text, tags] = texts[(n++) % texts.length];
    const ext = `demo-${acc}-${i}`;
    const post = Number(
      db.prepare("insert or ignore into posts (account_id, url, external_id, published_at, format, text, first_run_id) values (?, ?, ?, ?, 'text', ?, ?)")
        .run(acc, `https://example.com/post/${ext}`, ext, now - (i * 6 + acc) * DAY, text, run).lastInsertRowid,
    );
    if (!post) continue;
    const views = 400 + ((acc * 937 + i * 211) % 4000);
    db.prepare("insert into post_metric_snapshots (post_id, run_id, captured_at, views, likes, comments, shares, saves) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(post, run, now - DAY, views, Math.round(views * 0.04), Math.round(views * 0.006), Math.round(views * 0.003), acc === 4 ? Math.round(views * 0.01) : null);
    for (const t of tags) db.prepare("insert or ignore into post_topics (post_id, topic_id, set_by) values (?, ?, 'model')").run(post, topics[t]);
  }
}
console.log(`Seeded demo data in ${config.home}`);
