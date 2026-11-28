import type { Capability, Connector } from "../connectors/define";

export type Verdict = { ok: true } | { ok: false; reason: string };
const OK: Verdict = { ok: true };
const no = (reason: string): Verdict => ({ ok: false, reason });

// Verbs that change something on an account. Matched as the first word of a control's name.
const DENY_EN = [
  "follow", "unfollow", "like", "unlike", "post", "send", "delete", "remove", "message", "comment", "reply",
  "subscribe", "unsubscribe", "repost", "retweet", "quote", "share", "buy", "purchase", "pay", "block", "report",
  "save", "publish", "tweet", "connect", "invite", "accept", "endorse", "boost", "promote", "upgrade", "edit", "pin",
];
const DENY_ZH = ["关注", "取消关注", "点赞", "发布", "删除", "私信", "评论", "收藏", "分享", "举报", "购买", "回复", "转发", "保存"];
const ACTION_ROLES = new Set(["button", "menuitem", "switch", "checkbox", "radio", "option"]);

const firstWord = (s: string) => s.trim().toLowerCase().split(/[\s:·,.!?/]+/)[0] ?? "";
const stripZh = (s: string) => s.replace(/[\s+＋·,，.。!！?？:：()（）\d]/g, "");

export interface Policy {
  checkUrl(url: string): Verdict;
  checkClick(el: { role: string; name: string }): Verdict;
  checkType(el: { role: string; name: string }): Verdict;
  tick(kind: "step" | "page"): Verdict;
}

export function createPolicy(connector: Connector, capability: Capability, now: () => number = Date.now): Policy {
  const started = now();
  let steps = 0;
  let pages = 0;
  const { maxSteps, maxPages, maxMinutes } = connector.limits;

  const isWrite = capability.access === "write";

  return {
    checkUrl(url) {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return no(`not a valid URL: ${url}`);
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") return no(`only http(s) URLs are allowed, got ${u.protocol}`);
      const host = u.hostname.toLowerCase();
      const allowed = connector.domains.some((d) => host === d || host.endsWith(`.${d}`));
      return allowed ? OK : no(`${host} is outside this connector's sites (${connector.domains.join(", ")})`);
    },

    checkClick({ role, name }) {
      if (isWrite) return OK;
      const n = name.trim();
      const word = firstWord(n);
      const enHit = DENY_EN.includes(word) && (ACTION_ROLES.has(role) || n.toLowerCase() === word);
      const zh = stripZh(n);
      const zhHit = DENY_ZH.some((t) => zh === t || (ACTION_ROLES.has(role) && zh.startsWith(t) && zh.length <= t.length + 2));
      return enHit || zhHit ? no(`"${n}" looks like an action that changes the account; read-only jobs can't click it`) : OK;
    },

    checkType({ name }) {
      if (isWrite) return OK;
      const n = name.toLowerCase();
      const allowed = capability.allowTypeInto.some((f) => n.includes(f.toLowerCase()));
      return allowed ? OK : no(`typing into "${name}" isn't allowed for a read-only job`);
    },

    tick(kind) {
      if (now() - started > maxMinutes * 60_000) return no(`time limit (${maxMinutes} min) reached`);
      if (kind === "step" && ++steps > maxSteps) return no(`step limit (${maxSteps}) reached`);
      if (kind === "page" && ++pages > maxPages) return no(`page limit (${maxPages}) reached`);
      return OK;
    },
  };
}
