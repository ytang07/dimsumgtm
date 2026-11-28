import type { Locator, Page } from "playwright-core";

export interface RefInfo {
  role: string;
  name: string;
}

export interface Snapshot {
  text: string;
  refs: Map<string, RefInfo>;
}

export const SNAPSHOT_CAP = 40_000;

// Runs in the page. Stamps data-ah-ref on interactive elements and returns one line per
// control or inline-text block, indented by nesting depth.
function collect(): { lines: string[]; refs: [string, { role: string; name: string }][] } {
  const lines: string[] = [];
  const refs: [string, { role: string; name: string }][] = [];
  let n = 0;
  document.querySelectorAll("[data-ah-ref]").forEach((el) => el.removeAttribute("data-ah-ref"));

  const INTERACTIVE = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);
  const INTERACTIVE_ROLES = new Set(["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch", "combobox", "textbox", "searchbox"]);
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);
  const BLOCKY = new Set(["block", "flex", "grid", "table", "list-item", "table-row", "table-cell"]);
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  const quote = (s: string) => `"${s.slice(0, 160).replace(/"/g, "'")}"`;

  const visible = (el: Element) => {
    const anyEl = el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
    if (anyEl.checkVisibility && !anyEl.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };

  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(" ")[0];
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : "text";
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "SELECT") return "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "INPUT") {
      const t = (el as HTMLInputElement).type;
      if (t === "checkbox" || t === "radio") return t;
      if (t === "button" || t === "submit" || t === "reset") return "button";
      if (t === "search") return "searchbox";
      return "textbox";
    }
    return "";
  };

  // Relative times ("3 hours ago") carry the exact date in <time datetime>; show both.
  const withTime = (el: Element, s: string) => {
    const dt = el.tagName === "TIME" ? el.getAttribute("datetime") : el.querySelector("time[datetime]")?.getAttribute("datetime");
    return dt && s && !s.includes(dt) ? `${s} (${dt})` : s;
  };

  const nameOf = (el: Element): string => withTime(el, rawName(el));

  const rawName = (el: Element): string => {
    const label = el.getAttribute("aria-label");
    if (label) return clean(label);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (clean(t)) return clean(t);
    }
    const text = clean((el as HTMLElement).innerText ?? el.textContent ?? "");
    if (text) return text.slice(0, 120);
    return clean(
      el.getAttribute("title") ?? el.getAttribute("placeholder") ?? el.getAttribute("alt") ?? (el as HTMLInputElement).value ?? "",
    );
  };

  const isInteractive = (el: Element) =>
    INTERACTIVE.has(el.tagName) || INTERACTIVE_ROLES.has(el.getAttribute("role") ?? "") || el.hasAttribute("onclick");

  const hasBlockChild = (el: Element) =>
    Array.from(el.children).some((c) => BLOCKY.has(getComputedStyle(c).display) || isInteractive(c));

  const walk = (el: Element, depth: number) => {
    if (SKIP.has(el.tagName.toUpperCase()) || !visible(el)) return;
    const pad = "  ".repeat(Math.min(depth, 12));
    if (isInteractive(el)) {
      const ref = `e${++n}`;
      el.setAttribute("data-ah-ref", ref);
      const role = roleOf(el) || "button";
      const name = nameOf(el);
      refs.push([ref, { role, name }]);
      const href = el.tagName === "A" ? ` -> ${(el as HTMLAnchorElement).href}` : "";
      lines.push(`${pad}[${ref}] ${role} ${quote(name)}${href}`);
      return;
    }
    if (/^H[1-6]$/.test(el.tagName)) {
      lines.push(`${pad}heading ${quote(clean((el as HTMLElement).innerText))}`);
      return;
    }
    if (el.tagName === "IMG") {
      const alt = clean(el.getAttribute("alt") ?? "");
      if (alt) lines.push(`${pad}img ${quote(alt)}`);
      return;
    }
    if (!hasBlockChild(el)) {
      const text = withTime(el, clean((el as HTMLElement).innerText ?? ""));
      if (text) lines.push(`${pad}text ${quote(text)}`);
      return;
    }
    for (const child of Array.from(el.children)) walk(child, depth + 1);
  };

  // When a dialog (e.g. a post opened over a profile) is showing, the page behind it is noise.
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], dialog[open]')).filter(visible);
  const top = dialogs.at(-1);
  if (top) {
    lines.push("dialog open (only its content is shown; close it or navigate to see the page)");
    walk(top, 0);
  } else {
    walk(document.body, 0);
  }
  return { lines, refs };
}

export async function snapshot(page: Page): Promise<Snapshot> {
  const { lines, refs } = await page.evaluate(collect);
  let text = `url: ${page.url()}\ntitle: ${await page.title()}\n` + lines.join("\n");
  if (text.length > SNAPSHOT_CAP) text = text.slice(0, SNAPSHOT_CAP) + "\n[snapshot truncated]";
  return { text, refs: new Map(refs) };
}

export function resolveRef(page: Page, ref: string): Locator {
  return page.locator(`[data-ah-ref="${ref.replace(/[^a-z0-9]/gi, "")}"]`).first();
}
