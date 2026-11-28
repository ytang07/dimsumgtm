import { chromium } from "playwright-core";
import { renderMarkdown } from "./markdown";

const CSS = `
  body { font: 13px/1.55 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #1d1d1f; margin: 0; }
  h1 { font-size: 22px; margin: 0 0 12px; } h2 { font-size: 16px; margin: 22px 0 8px; } h3 { font-size: 14px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0 14px; font-size: 12px; }
  th, td { border-bottom: 1px solid #ddd; padding: 5px 8px; text-align: left; vertical-align: top; }
  th { background: #f5f5f7; } blockquote { margin: 0 0 14px; padding: 8px 12px; background: #fff6e5; border-left: 3px solid #e0a100; }
  a { color: #0b57d0; } code { font-size: 11px; }
`;

export function reportHtml(markdown: string, title: string) {
  const body = renderMarkdown(markdown);
  const safeTitle = title.replace(/[<>&"]/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>${CSS}</style></head><body>${body}</body></html>`;
}

// PDF printing needs headless Chrome, so this uses its own short-lived browser, separate from the agent's window.
export async function renderPdf(markdown: string, title: string): Promise<Buffer> {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.setContent(reportHtml(markdown, title), { waitUntil: "load" });
    return await page.pdf({ format: "A4", margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" }, printBackground: true });
  } finally {
    await browser.close();
  }
}
