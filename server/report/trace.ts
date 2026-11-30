import { parseCount } from "../connectors/analytics";

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

// Removes the parts of a report whose numbers aren't claims about the data.
function claimsOnly(markdown: string): string {
  const cut = markdown.search(/^#{1,6}\s*Data used\b/im);
  let s = cut >= 0 ? markdown.slice(0, cut) : markdown;
  s = s.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
  s = s.replace(/\]\([^)]*\)/g, "] ").replace(/https?:\/\/\S+/g, " ");
  s = s.replace(/\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g, " ");
  s = s.replace(new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "gi"), " ");
  s = s.replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\b`, "gi"), " ");
  s = s.replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ");
  return s;
}

function collectNumbers(v: unknown, out: number[]) {
  if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectNumbers(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => collectNumbers(x, out));
}

const TOKEN = /(?<![\w.\/#-])[+\-−]?\d[\d,]*(?:\.\d+)?(?:\s?(?:[kKmMbB](?![a-zA-Z])|万|亿|w(?![a-zA-Z])|%))?/g;

function decimalsOf(token: string) {
  const m = /\.(\d+)/.exec(token);
  return m ? m[1].length : 0;
}

const MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, 万: 1e4, w: 1e4, 亿: 1e8 };

// One number token as written, with the value it shows (a percent keeps its percent value).
function readToken(raw: string) {
  const token = raw.replace(/,+$/, "").trim();
  const isPct = token.endsWith("%");
  const clean = token.replace("−", "-").replace(/%$/, "").replace(/\s/g, "");
  const suffix = /[kKmMbB万亿w]$/.exec(clean)?.[0];
  const value = suffix ? parseCount(clean) : Number(clean.replace(/,/g, ""));
  if (value == null || !Number.isFinite(value)) return null;
  const mult = suffix ? MULT[suffix.toLowerCase()] ?? 1 : 1;
  const shownValue = isPct ? value : suffix ? Number(clean.replace(/[^\d.+-]/g, "")) * mult : value;
  return { token, isPct, clean, suffix, value, mult, shownValue };
}

export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const raw of text.match(TOKEN) ?? []) {
    const t = readToken(raw);
    if (t) out.push(t.shownValue);
  }
  return out;
}

export function findUntracedNumbers(markdown: string, toolResults: unknown[]): string[] {
  const known: number[] = [];
  collectNumbers(toolResults, known);
  const text = claimsOnly(markdown);
  const untraced: string[] = [];
  for (const raw of text.match(TOKEN) ?? []) {
    const t = readToken(raw);
    if (!t) continue;
    const { token, isPct, clean, value, mult, shownValue } = t;
    const abs = Math.abs(value);
    const plain = !isPct && /^[+-]?\d+$/.test(clean);
    if (plain && abs <= 10) continue;
    if (plain && abs >= 1900 && abs <= 2100 && !clean.startsWith("+") && !clean.startsWith("-")) continue;

    const precision = 0.5 * 10 ** -decimalsOf(clean) * mult;
    const tol = (target: number) => Math.max(precision, Math.abs(target) * 0.005);
    const matches = known.some((k) => {
      const candidates = isPct ? [k, k * 100] : [k];
      return candidates.some((c) => Math.abs(Math.abs(c) - Math.abs(shownValue)) <= tol(shownValue));
    });
    if (!matches) untraced.push(token);
  }
  return untraced;
}
