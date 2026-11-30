# Content Studio, Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a source library, a remembered style guide, and a studio pipeline. The studio turns one or more sources into an English carousel (PNG slides and a PDF), stopping at three check-ins.

**Architecture:**
- **Folder.** A new top-level `studio/` folder, mounted into the existing Fastify app and React UI. It reuses Agent Hub's DB, model registry, providers and config.
- **Library.** Readers turn a blog URL, an arXiv link or an uploaded file into stored passages and images. A vision model then describes the images.
- **Pipeline.** The studio runs as a state machine on a project row: angles → script → render → self-review. Every model step uses forced tool calls validated with zod.
- **Rendering.** Slides are Remotion compositions rendered with `renderStill`. Each composition reports its own text fit through the browser console. The PDF is assembled from the PNGs.

**Tech Stack:**
- Existing: TypeScript, Fastify 5, better-sqlite3, zod 4, React 19, Vite, vitest, playwright-core.
- New: `remotion`, `@remotion/bundler`, `@remotion/renderer`, `@remotion/google-fonts`, `@mozilla/readability`, `jsdom`, `pdfjs-dist`, `@napi-rs/canvas`, `sharp`, `pdf-lib`, `fflate`.

**Spec:** `docs/superpowers/specs/2026-11-29-content-studio-design.md`

## Global Constraints

**Scope and language**
- Phase 1 only: library (blog, arXiv, uploaded files), style guide, and the pipeline with three check-ins.
- Outputs are PNG and PDF. No MP4/GIF, Rednote, translation or voiceover yet.
- Slides are English. Chinese sources are read in Chinese, and nothing Chinese-specific is built.

**Where it lives**
- All new code goes in `studio/` (server side) and `web/pages/` (UI).
- Data goes under `~/.agent-hub/studio/` (`config.studioDir`).
- Bound to 127.0.0.1. The existing Origin/Host hook covers new routes automatically, because they register on the same app.

**Database**
- One new migration, appended to the end of `MIGRATIONS` in `server/db/schema.ts`.
- Another session is adding multi-account migrations at the same time. Append after whatever is last when you start, and never edit an existing migration.
- Every table has `user_id text not null default 'local'`, and every query filters on `user_id = 'local'` (existing convention).

**Dependencies and licensing**
- Remotion: all `@remotion/*` packages and `remotion` on the **same exact 4.x version**, installed with `npm i -E`. Do not upgrade to 5.x; its license changes and must be re-checked first.
- Remotion's Chrome Headless Shell is downloaded once by `ensureBrowser()`. **Ask the user before the first run that downloads it.**

**Models**
- Every model call uses `forceTool` and validates the tool's args with zod. On a validation failure, retry once with the error appended, then fail the stage with a readable message.
- Images sent to models are PNG (`Part` only allows `image/png`).

**Slide content**
- Templates never hard-code a color or font. They read only from the brand theme (`studio/templates/theme.ts`).
- Starting brand colors: the logo's blue, yellow and white, sampled from the logo file. Text colors are near-black `#1A1A1A` and grey `#5F6368`.
- Default placement: logo, headshot and handle on the cover and closing slides only.
- Claims: a claim's status is `traced`, `flagged` or `kept`. Approval at check-in 2 is refused while any claim is `flagged`. "Keep anyway" sets `kept` and records when.
- A take (`slide.take`) is optional, marked as opinion, and never traced. The script prompt must say not to invent one when the angle doesn't call for it.
- Credits: the closing slide names the authors of every source not marked `mine`.

**Presets**

| id | width × height | PDF |
|---|---|---|
| `carousel-4x5` | 1080×1350 | yes |
| `square` | 1080×1080 | yes |
| `landscape` | 1600×900 | no |

**Settings and limits**
- Default settings: `maxWordsPerSlide: 30`, `slideCount: { min: 5, max: 10 }`, `defaultPresets: ["carousel-4x5"]`.
- Self-review: at most **2** fix rounds.
- Rough previews at check-in 2 render at `scale: 0.4`.
- No personal details in outgoing requests. The User-Agent for fetches is `agent-hub-studio`.

## Review Focus

1. **A source bundle far bigger than the model's context**, such as a 40-page paper plus two long posts. Expected: the angles still come back, and check-in 1 says which sources were shortened and by how much. Pinned in Task 10 (`buildSourceContext` budget test).
2. **A blog URL that yields no article**: a paywall, a login wall, a JS error, or under 300 characters of text. Expected: the source is `failed` with a readable reason, never stored as an empty `ready` source. Pinned in Task 4.
3. **The model returns ids that don't exist**: unknown layout, a passage id from another source, or an image id not in the project's sources. Expected: bad passage ids are dropped and the claim is flagged; an unknown layout or image triggers the retry, then a clear failure. Pinned in Task 10.
4. **Agent Hub stops or rendering throws mid-stage** (Chrome download fails, a font doesn't load). Expected: the project goes to `failed`, keeping the stage it was in, and Retry resumes that stage. It never sticks in `rendering`. Pinned in Task 12.
5. **Deleting a source that a project uses.** Expected: refused with 409 and the project titles. The project's slides would otherwise point at passages that no longer exist. Pinned in Task 3.

---

## File structure

```
studio/
  types.ts                 shared server types (Source, Passage, SourceImage, Slide, Claim, Project, Preset)
  paths.ts                 studio subfolders under config.studioDir
  assets.ts                content-addressed asset store (logos, headshots, fonts) + toPng()
  library/
    passages.ts            splitPassages()
    store.ts               save/list/get/delete sources, passages, images
    blog.ts                readBlog()
    pdf.ts                 readPdf() (text + figure-page images)
    arxiv.ts               parseArxivId(), readArxiv()
    file.ts                readUpload()
    describe.ts            describeImages() (vision model)
    add.ts                 addSource()/refreshSource(): reader → store → describe, async
  style/
    store.ts               brand kit + settings + rules CRUD
    colors.ts              sampleLogoColors()
    rules.ts               extractRules() (model) + applyExtracted()
  templates/               Remotion bundle entry (browser code only; no node imports)
    index.ts               registerRoot
    Root.tsx               <Composition id="Slide" …/> with calculateMetadata
    Slide.tsx              picks the layout, wraps the brand frame
    layouts.ts             LAYOUTS: id → zod slot schema (imported by server too)
    layouts/*.tsx          Cover, Point, List, Stat, Quote, Figure, Comparison, Closing
    theme.ts               brand → CSS variables; the only file allowed hex literals
    fit.ts                 useFit() hook + STUDIO_FIT console report
    fonts.ts               built-in Google fonts + uploaded FontFace loading
  create/
    presets.ts             PRESETS
    render.ts              getBundle(), renderSlides(), assemblePdf()
    assetServer.ts         serveFiles()
    trace.ts               checkSlides()
    context.ts             buildSourceContext()
    angles.ts              proposeAngles()
    script.ts              writeScript(), reviseSlides(), creditsFor()
    review.ts              reviewSlides()
    projects.ts            project rows, state transitions, outputs
    runner.ts              runStage(), recoverStudio()
  routes.ts                studioRoutes(app, deps)
web/pages/Library.tsx, Studio.tsx, StudioProject.tsx, StyleGuide.tsx
tests/studio/**            one test file per module
```

Modify: `server/config.ts` (`studioDir`), `server/db/schema.ts` (migration), `server/app.ts` (register routes), `server/index.ts` (boot recovery, bundle warm-up), `server/report/trace.ts` (export `numbersIn`), `tsconfig.json` (include `studio`), `web/App.tsx` (rail and routes), `web/api.ts` (types), `README.md`.

---

### Task 1: Scaffold: dependencies, config, migration, shared types

**Files:**
- Modify: `package.json`, `tsconfig.json` (add `"studio"` to `include`), `server/config.ts`, `server/db/schema.ts`
- Create: `studio/types.ts`, `studio/paths.ts`
- Test: `tests/studio/schema.test.ts`, extend `tests/config.test.ts`

**Interfaces:**
- Produces:
  - `Config.studioDir: string` (= `join(home, "studio")`, created with the others)
  - `studioPaths(studioDir) => { sources: string; assets: string; projects: string }` (creates them)
  - the types below

```ts
// studio/types.ts
export type SourceKind = "blog" | "arxiv" | "file";
export type SourceStatus = "reading" | "ready" | "failed";
export interface Source { id: number; kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; mine: boolean; status: SourceStatus; error: string | null; addedAt: number; readAt: number | null }
export interface Passage { id: number; sourceId: number; n: number; section: string | null; text: string }
export interface SourceImage { id: number; sourceId: number; n: number; path: string; width: number; height: number; caption: string | null; description: string | null; slideWorthy: boolean }
export interface ReadResult { kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; paragraphs: { section: string | null; text: string }[]; images: { bytes: Buffer; caption: string | null }[] } // images already PNG
export type LayoutId = "cover" | "point" | "list" | "stat" | "quote" | "figure" | "comparison" | "closing";
export interface Claim { text: string; kind: "fact" | "comparison" | "quote"; passageIds: number[]; status: "traced" | "flagged" | "kept"; reason: string | null; keptAt: number | null }
export interface Slide { n: number; layout: LayoutId; slots: Record<string, unknown>; figureImageId: number | null; take: string | null; claims: Claim[]; issues: string[]; changedInReview: boolean }
export type ProjectState = "reading" | "angles" | "scripting" | "script" | "rendering" | "review" | "done" | "failed";
export interface Angle { hook: string; audience: string; argument: string; slideCount: number }
export interface Project { id: number; title: string; modelId: number; presets: PresetId[]; sourceIds: number[]; state: ProjectState; failedFrom: ProjectState | null; error: string | null; progress: string | null; angles: Angle[]; contextNote: string | null; chosenAngle: Angle | null; usage: { inputTokens: number; outputTokens: number }; createdAt: number; updatedAt: number }
export type PresetId = "carousel-4x5" | "square" | "landscape";
```

- [ ] **Step 1: Install dependencies**

Run: `npm i -E remotion@4 @remotion/bundler@4 @remotion/renderer@4 @remotion/google-fonts@4 @mozilla/readability jsdom pdfjs-dist @napi-rs/canvas sharp pdf-lib fflate && npm i -D -E @types/jsdom`

Then check that every `remotion` and `@remotion/*` entry in `package.json` shows the same version. If not, reinstall them pinned to the lowest version shown.

- [ ] **Step 2: Write the failing tests**

```ts
// tests/studio/schema.test.ts
it("creates the studio tables", () => {
  const db = tempDb();
  const names = (db.prepare("select name from sqlite_master where type='table' and name like 'studio_%'").all() as any[]).map((r) => r.name).sort();
  expect(names).toEqual(["studio_assets", "studio_brand", "studio_checkins", "studio_images", "studio_outputs", "studio_passages",
    "studio_project_sources", "studio_projects", "studio_rules", "studio_slides", "studio_sources"]);
});
it("refuses a second source with the same origin", () => { /* insert twice → throws /UNIQUE/ */ });
// tests/config.test.ts: expect(loadConfig({ AGENT_HUB_HOME: dir }).studioDir).toBe(join(dir, "studio"))
```

- [ ] **Step 3: Run them to make sure they fail**

Run: `npx vitest run tests/studio/schema.test.ts tests/config.test.ts`. Expected: FAIL (no tables; `studioDir` undefined).

- [ ] **Step 4: Append the migration**

```sql
create table studio_sources (id integer primary key, user_id text not null default 'local', kind text not null check (kind in ('blog','arxiv','file')),
  origin text not null, title text not null default '', authors text not null default '[]', published_at integer, mine integer not null default 0,
  status text not null check (status in ('reading','ready','failed')), error text, added_at integer not null, read_at integer, unique (user_id, origin));
create table studio_passages (id integer primary key, source_id integer not null references studio_sources(id) on delete cascade, n integer not null, section text, text text not null, gloss text);
create index studio_passages_source on studio_passages(source_id, n);
create table studio_images (id integer primary key, source_id integer not null references studio_sources(id) on delete cascade, n integer not null,
  path text not null, width integer not null, height integer not null, caption text, description text, slide_worthy integer not null default 0);
create table studio_assets (id integer primary key, user_id text not null default 'local', sha256 text not null, role text not null check (role in ('logo','headshot','font')),
  path text not null, mime text not null, name text, created_at integer not null);
create table studio_brand (user_id text primary key default 'local', kit text not null, settings text not null);
create table studio_rules (id integer primary key, user_id text not null default 'local', text text not null, status text not null default 'active' check (status in ('active','replaced','deleted')),
  replaced_by integer references studio_rules(id), project_id integer, checkin integer, created_at integer not null);
create table studio_projects (id integer primary key, user_id text not null default 'local', title text not null, model_id integer not null, presets text not null,
  state text not null, failed_from text, error text, progress text, angles text not null default '[]', context_note text, chosen_angle text, usage text not null default '{"inputTokens":0,"outputTokens":0}',
  created_at integer not null, updated_at integer not null);
create table studio_project_sources (project_id integer not null references studio_projects(id) on delete cascade, source_id integer not null references studio_sources(id), primary key (project_id, source_id));
create table studio_slides (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, n integer not null, layout text not null,
  slots text not null, figure_image_id integer references studio_images(id), take text, claims text not null default '[]', issues text not null default '[]', changed_in_review integer not null default 0);
create table studio_outputs (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null, kind text not null check (kind in ('png','pdf','preview')),
  slide_n integer, path text not null, created_at integer not null);
create table studio_checkins (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, checkin integer not null, comment text not null, created_at integer not null);
```

Note: `studio_project_sources.source_id` has no cascade on purpose (Review Focus 5).

- [ ] **Step 5: Add `studioDir` to `Config`, `studio/types.ts` and `studio/paths.ts`**

- [ ] **Step 6: Run the tests and make sure they pass**

Run: `npx vitest run tests/studio/schema.test.ts tests/config.test.ts && npm run typecheck`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json server/config.ts server/db/schema.ts studio/types.ts studio/paths.ts tests/studio/schema.test.ts tests/config.test.ts
git commit -m "Add the studio's tables, folders and dependencies"
```

---

### Task 2: Asset store and PNG conversion

**Files:**
- Create: `studio/assets.ts`
- Test: `tests/studio/assets.test.ts`

**Interfaces:**
- Consumes: `studioPaths()` (Task 1)
- Produces:
  - `toPng(bytes: Buffer): Promise<{ png: Buffer; width: number; height: number }>`: converts JPEG, PNG, WebP, GIF (first frame) or SVG with sharp. Throws `UnsupportedImageError` otherwise.
  - `saveAsset(db, dir, bytes: Buffer, mime: string, role: "logo" | "headshot" | "font", name?: string): AssetRow`
  - `getAsset(db, id): AssetRow | undefined`
  - `AssetRow = { id; sha256; role; path; mime; name }`

- [ ] **Step 1: Write the failing tests**
  - `toPng` turns a 40×20 JPEG (made with sharp in the test) into PNG bytes starting `89504e47`, with width 40 and height 20.
  - `toPng(Buffer.from("hello"))` rejects with `UnsupportedImageError`.
  - `saveAsset` called twice with the same bytes returns the same id, and writes one file at `assets/<sha256>.<ext>`.
  - Accepted mimes: `image/png`, `image/jpeg`, `image/webp`, `image/svg+xml` (logo and headshot), and `font/ttf`, `font/otf`, `font/woff2` (font). A font mime sent with role `logo` throws.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/assets.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement it.** Store by content hash, like `server/publish/media.ts`.
- [ ] **Step 4: Run to verify they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** Run `git commit -m "Add the studio asset store"`.

---

### Task 3: Passages and the source store

**Files:**
- Create: `studio/library/passages.ts`, `studio/library/store.ts`
- Test: `tests/studio/passages.test.ts`, `tests/studio/source-store.test.ts`

**Interfaces:**
- Consumes: the types (Task 1)
- Produces:
  - `splitPassages(paragraphs: { section: string | null; text: string }[]): { section: string | null; text: string }[]`. It collapses whitespace and drops empty paragraphs. A paragraph under 200 characters is merged into the next one in the same section. One over 1,200 characters is split at the last sentence end (`. ` `? ` `! ` `。`) before 1,200.
  - `createSource(db, kind, origin): { source: Source; existed: boolean }`. Inserts with status `reading`; returns the existing row on an origin match.
  - `storeRead(db, sourceDir, sourceId, read: ReadResult, mine: boolean): void`. One transaction: replaces passages and images, sets the metadata, `status='ready'`, `read_at`. Images are written as `<sourceDir>/<id>/<n>.png`.
  - `failSource(db, id, error: string)`
  - `getSource(db, id)`, `listSources(db, { q?, kind? }): Source[]` (newest first; `q` matches title or origin)
  - `getPassages(db, sourceIds: number[]): Passage[]`, `getImages(db, sourceIds: number[]): SourceImage[]`
  - `setMine(db, id, mine)`
  - `deleteSource(db, id): { ok: true } | { ok: false; projects: string[] }`

- [ ] **Step 1: Write the failing tests**

```ts
it("merges short paragraphs and splits long ones at a sentence end", () => {
  const out = splitPassages([{ section: "Intro", text: "Short one." }, { section: "Intro", text: "A".repeat(250) + "." }, { section: "Intro", text: ("Sentence. ").repeat(200) }]);
  expect(out[0].text.startsWith("Short one. AAA")).toBe(true);
  expect(out.every((p) => p.text.length <= 1200)).toBe(true);
  expect(out.slice(1).every((p) => /[.?!。]$/.test(p.text))).toBe(true);
});
it("dedupes by origin", () => { const a = createSource(db, "blog", "https://b.com/x"); expect(createSource(db, "blog", "https://b.com/x")).toMatchObject({ existed: true, source: { id: a.source.id } }); });
it("refuses to delete a source a project uses, naming the project", () => {
  // insert a project "Eval loops" that uses the source
  expect(deleteSource(db, id)).toEqual({ ok: false, projects: ["Eval loops"] });
});
it("storeRead replaces old passages on refresh", () => { /* storeRead twice with different paragraphs → only the second set */ });
```

- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/passages.test.ts tests/studio/source-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Store library sources as passages and images"`.

---

### Task 4: Blog reader

**Files:**
- Create: `studio/library/blog.ts`
- Test: `tests/studio/blog.test.ts`, fixtures `tests/fixtures/studio/blog.html`, `tests/fixtures/studio/paywall.html`

**Interfaces:**
- Consumes: `toPng()` (Task 2)
- Produces:
  - `readBlog(url: string, opts?: { launch?: () => Promise<Browser> }): Promise<ReadResult>`. Throws `ReadError(message)` with a message fit to show the user.

How it works:
- Load the page in a fresh headless Chrome (`chromium.launch({ channel: "chrome", headless: true })`, as in `server/report/pdf.ts`). Wait for `networkidle`, capped at 20 s.
- Run `@mozilla/readability` on `page.content()` through jsdom. Paragraphs come from `<p>`, `<li>` and `<blockquote>` in the article. `section` is the nearest preceding `<h2>`/`<h3>`.
- Metadata: title from Readability, author from `byline` or `meta[name=author]`, date from `article:published_time` or `<time datetime>`.
- Images: the article's `<img>` elements, downloaded via the page context. At most 30. Skip any under 300×200 after `toPng`. Caption from the parent `<figure><figcaption>`, else `alt`.

- [ ] **Step 1: Write the failing tests.** Serve the fixtures from a local `http.createServer`, following `tests/helpers/fixture-server.ts`.
  - `blog.html` (an article with an h2, three paragraphs and a 600×400 PNG in a figure with a caption) gives the title, 1 image with its caption, and paragraphs whose `section` equals the h2 text.
  - A 16×16 icon image in the same page is skipped.
  - `paywall.html` (under 300 characters of body text) rejects with `ReadError` matching `/couldn't find an article/i`.
  - A 404 URL rejects with `ReadError` matching `/404/`.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/blog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `readBlog`.** Send User-Agent `agent-hub-studio`. Under 300 characters of article text means `ReadError("Couldn't find an article on this page. It may need a sign-in.")`.
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Read blog posts into the library"`.

---

### Task 5: PDF reader and file uploads

**Files:**
- Create: `studio/library/pdf.ts`, `studio/library/file.ts`
- Test: `tests/studio/pdf.test.ts`, `tests/studio/file.test.ts`

**Interfaces:**
- Consumes: `toPng()` (Task 2)
- Produces:
  - `readPdf(bytes: Buffer, origin: string): Promise<ReadResult>` with `kind: "file"`. The caller overrides `kind` for arXiv.
    - Text: pdfjs `getTextContent` per page. Join items into lines, split paragraphs on blank lines or large vertical gaps, and drop lines that are only a page number.
    - Title: PDF metadata `Title`, else the first line on page 1.
    - Figures: every page that has a line matching `/^(Figure|Fig\.)\s*\d+[:.]/i` is rendered at 2× with `@napi-rs/canvas`, as a full-page image. That line plus the rest of its paragraph is the caption. *(My call: whole pages, not cropped. Self-review flags an unreadable figure.)*
  - `readUpload(bytes: Buffer, mime: string, name: string): Promise<ReadResult>`
    - `application/pdf` goes through `readPdf`.
    - `text/markdown` and `text/plain` are split on blank lines, and `#` headings become `section`.
    - `image/*` gives no paragraphs and one image, captioned with the file name.
    - Origin is `file:<sha256>`.

- [ ] **Step 1: Write the failing tests.** Build the PDF in the test with pdf-lib: page 1 has a title and two paragraphs; page 2 has "Figure 1: Error rate by step" and text.
  - `readPdf` returns ≥ 2 paragraphs, one image whose caption starts with "Figure 1", and title "Agents That Check".
  - `readUpload` of markdown `"# Intro\n\nHello world.\n\n## Method\n\nWe test."` gives sections `["Intro", "Method"]`.
  - An unsupported mime rejects with `ReadError`.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/pdf.test.ts tests/studio/file.test.ts`.
- [ ] **Step 3: Implement them.** Load pdfjs with `pdfjs-dist/legacy/build/pdf.mjs` (works in Node).
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Read PDFs and uploaded files into the library"`.

---

### Task 6: arXiv reader

**Files:**
- Create: `studio/library/arxiv.ts`
- Test: `tests/studio/arxiv.test.ts`, fixtures `tests/fixtures/studio/arxiv-html.html`, `tests/fixtures/studio/arxiv-atom.xml`

**Interfaces:**
- Consumes: `readPdf()` (Task 5), `toPng()`
- Produces:
  - `parseArxivId(url: string): string | null`. Accepts `arxiv.org/abs/<id>`, `/pdf/<id>(.pdf)?`, `/html/<id>`, with or without `vN`. Returns the id **without** version.
  - `readArxiv(id: string, opts?: { base?: string; apiBase?: string }): Promise<ReadResult>`. Defaults are `https://arxiv.org` and `https://export.arxiv.org`.
    - `origin` is `https://arxiv.org/abs/<id>`, so every link form dedupes to one source.
    - Metadata from `<apiBase>/api/query?id_list=<id>`: title, authors and published date from the Atom XML.
    - Body from `<base>/html/<id>`: parse with jsdom; paragraphs from `.ltx_para`/`p` in `section` elements, with `section` taken from the section heading. Figures from `figure.ltx_figure`: `img` src resolved against the page URL, caption from `figcaption`.
    - If the HTML version is 404, fall back to `<base>/pdf/<id>` through `readPdf`, keeping the Atom metadata.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([["https://arxiv.org/abs/2611.01234v2", "2611.01234"], ["https://arxiv.org/pdf/2611.01234.pdf", "2611.01234"], ["https://arxiv.org/html/2611.01234v1", "2611.01234"], ["https://example.com/x", null]])("parses %s", (u, id) => expect(parseArxivId(u)).toBe(id));
it("reads the HTML version with Atom metadata", async () => { /* local server serves both fixtures */
  const r = await readArxiv("2611.01234", { base, apiBase: base });
  expect(r).toMatchObject({ kind: "arxiv", origin: "https://arxiv.org/abs/2611.01234", authors: ["Ada Lovelace", "Alan Turing"] });
  expect(r.images[0].caption).toMatch(/^Figure 1/);
});
it("falls back to the PDF when there is no HTML version", async () => { /* /html → 404, /pdf → pdf-lib bytes; r.paragraphs.length > 0 */ });
```

- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/arxiv.test.ts`.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Read arXiv papers, preferring the HTML version"`.

---

### Task 7: Image descriptions, adding sources, and library routes

**Files:**
- Create: `studio/library/describe.ts`, `studio/library/add.ts`, `studio/routes.ts`
- Modify: `server/app.ts` (register `studioRoutes` when `db && config`)
- Test: `tests/studio/describe.test.ts`, `tests/studio/library-routes.test.ts`

**Interfaces:**
- Consumes: readers (Tasks 4–6), the store (Task 3), `ProviderFor` from `server/providers/registry.ts`
- Produces:
  - `describeImages(provider: ModelProvider, images: SourceImage[], sourceTitle: string): Promise<Map<number, { description: string; slideWorthy: boolean }>>`
    - Batches of 6 images, each image as a PNG part. Images over 1,600 px wide are downscaled with sharp.
    - Forced tool `describe_images`, args `{ images: { imageId: number; description: string; slideWorthy: boolean }[] }`. Ids outside the batch are ignored.
  - `addSource(deps: StudioDeps, input: { url: string } | { upload: { bytes: Buffer; mime: string; name: string } }, modelId: number | null): { source: Source; existed: boolean }`
    - Returns at once with status `reading`, and runs read → `storeRead` → describe in the background.
    - A `ReadError` (or any error) calls `failSource` with its message.
    - No `modelId` means descriptions are skipped and left `null`.
    - The reader is picked by `parseArxivId(url)` first, then blog.
    - `mine` defaults to `true` when the URL's host is in the brand kit's `ownDomains` (Task 8; read via `getBrand(db).kit.ownDomains`, `[]` until then), else `false`. Uploads default to `true`.
  - `refreshSource(deps, id, modelId)`
  - `StudioDeps = { db: Db; config: Config; providerFor?: ProviderFor; readers?: Partial<{ blog: typeof readBlog; arxiv: typeof readArxiv }>; render?: RenderFn }`
    - Readers and the renderer can be injected for tests.
    - `RenderFn` is the type of `renderSlides` (Task 9); Tasks 11–12 call `deps.render ?? renderSlides`.
    - Declare `RenderFn` here as `(input: RenderInput) => Promise<RenderedSlide[]>`, with the shapes Task 9 defines.
  - `studioRoutes(app, deps: StudioDeps)` with these library routes:
    - `POST /api/studio/sources {url, modelId?}`
    - `POST /api/studio/sources/upload` (raw body; headers `content-type`, `x-file-name`; query `modelId`; 100 MB limit)
    - `GET /api/studio/sources?q=&kind=`
    - `GET /api/studio/sources/:id` (source plus `passages`, plus `images` without `path`)
    - `PATCH /api/studio/sources/:id {mine}`
    - `POST /api/studio/sources/:id/refresh {modelId?}`
    - `DELETE /api/studio/sources/:id` (409 `{ error, projects }` when in use)
    - `GET /api/studio/images/:id` (PNG)

- [ ] **Step 1: Write the failing tests**
  - `describeImages` with `scriptedProvider` returning one valid id and one foreign id: the map holds only the valid one, and the request had 1 image part per image.
  - Routes: inject `readers.blog` returning a fixed `ReadResult`. `POST /api/studio/sources` gives `status: "reading"`. After `await vi.waitFor(...)`, `GET` shows `ready` with passages. Posting the same URL again gives `existed: true`.
  - A reader throwing `ReadError("Couldn't find an article…")` leaves the source `failed` with that error.
  - `DELETE` on a source used by a project gives 409 with its project titles.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/describe.test.ts tests/studio/library-routes.test.ts`.
- [ ] **Step 3: Implement them and register the routes in `buildApp`.**
- [ ] **Step 4: Run to verify they pass.** Then run `npm test`; the existing suite must still pass.
- [ ] **Step 5: Commit.** Run `git commit -m "Add sources to the library from links and uploads"`.

---

### Task 8: Style guide: brand kit, logo colors, remembered rules

**Files:**
- Create: `studio/style/store.ts`, `studio/style/colors.ts`, `studio/style/rules.ts`
- Modify: `studio/routes.ts`
- Test: `tests/studio/colors.test.ts`, `tests/studio/style.test.ts`

**Interfaces:**
- Consumes: `saveAsset`/`getAsset` (Task 2)
- Produces:

```ts
export type ColorRole = "primary" | "accent" | "surface" | "text" | "muted";
export interface BrandKit { colors: Record<ColorRole, string>; fonts: { heading: FontChoice; body: FontChoice }; handles: string[]; logoAssetId: number | null; headshotAssetId: number | null;
  ownDomains: string[]; placement: { logo: "cover-closing" | "all" | "none"; headshot: "cover-closing" | "none"; handle: "cover-closing" | "all" }; colorsSampled: boolean }
export type FontChoice = { builtin: "Inter" | "Poppins" | "Space Grotesk" | "DM Serif Display" | "Source Serif 4" } | { assetId: number };
export interface StudioSettings { maxWordsPerSlide: number; slideCount: { min: number; max: number }; defaultPresets: PresetId[] }
export interface Rule { id: number; text: string; status: "active" | "replaced" | "deleted"; replacedBy: number | null; projectId: number | null; checkin: number | null; createdAt: number }
```

- `DEFAULT_KIT`:
  - colors: primary `#1F4FD8`, accent `#F5C518`, surface `#FFFFFF`, text `#1A1A1A`, muted `#5F6368`
  - fonts: heading Space Grotesk, body Inter
  - placement: all `cover-closing`
  - `colorsSampled: false`
- `DEFAULT_SETTINGS`: as in Global Constraints.
- `getBrand(db): { kit: BrandKit; settings: StudioSettings }` (defaults until saved)
- `saveBrand(db, patch: { kit?: Partial<BrandKit>; settings?: Partial<StudioSettings> })`
- Rule store: `listRules(db, { includeHistory?: boolean }): Rule[]`, `addRule(db, text, from?: { projectId; checkin })`, `updateRule(db, id, text)`, `deleteRule(db, id)` (sets status `deleted`)
- `sampleLogoColors(png: Buffer): { primary?: string; accent?: string; surface?: string }`
  1. Resize to at most 128 px.
  2. Drop pixels with alpha < 128.
  3. Bucket by 4 bits per channel and rank buckets by count.
  4. Take each bucket's mean color, keeping colors more than 60 apart in RGB distance from those already picked, up to 6.
  5. surface = the most frequent color with HSL lightness > 0.9; primary = the most frequent with hue 190–260 and saturation > 0.35; accent = the most frequent with hue 35–65 and saturation > 0.35.
- `extractRules(provider, comment: string, active: Rule[], context: string): Promise<{ pieceOnly: string; always: { text: string; replaces: number[] }[]; settings: Partial<StudioSettings> }>`
  - Forced tool `extract_rules`. The system prompt says:
    - "always" is only for what Yujian states as a general preference ("always", "never", "from now on", or a style or format statement not tied to this piece's content)
    - `replaces` lists the active rule ids on the same subject
    - `settings` is filled only when a rule sets words per slide, slide count or default presets
- `applyExtracted(db, extracted, from: { projectId; checkin }): Rule[]`
  - Adds each new rule and marks the rules it replaces `replaced` with `replaced_by`. Replaced ids that aren't active are ignored.
  - Merges `settings`.
  - Returns the new rules (the UI shows "Saved to style guide: … (undo)"; undo is `DELETE /api/studio/style/rules/:id` plus restoring the replaced rules → `POST /api/studio/style/rules/:id/undo`).
- Routes:
  - `GET /api/studio/style`: kit, settings, active rules, plus asset metadata
  - `PUT /api/studio/style {kit?, settings?}`: zod-validated; hex colors must match `/^#[0-9a-f]{6}$/i`
  - `POST /api/studio/style/assets?role=logo|headshot|font` (raw body)
  - `POST /api/studio/style/sample-colors`: samples from the saved logo and sets `colorsSampled: true`; 400 if there's no logo or no blue/yellow was found, with which roles were found
  - `POST`/`PATCH`/`DELETE /api/studio/style/rules[/:id]`, `POST /api/studio/style/rules/:id/undo`
  - `GET /api/studio/assets/:id`

- [ ] **Step 1: Write the failing tests**

```ts
it("samples blue, yellow and white from a logo", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ffffff"/><rect width="90" height="100" fill="#1b4fd6"/><circle cx="150" cy="50" r="40" fill="#f6c21a"/></svg>`;
  const { png } = await toPng(Buffer.from(svg));
  const c = sampleLogoColors(png);
  expect(near(c.primary!, "#1b4fd6")).toBe(true); expect(near(c.accent!, "#f6c21a")).toBe(true); expect(near(c.surface!, "#ffffff")).toBe(true);
});
it("a new rule replaces the active rule on the same subject, and undo restores it", () => {
  const old = addRule(db, "max 30 words per slide");
  const [added] = applyExtracted(db, { pieceOnly: "", always: [{ text: "max 25 words per slide", replaces: [old.id] }], settings: { maxWordsPerSlide: 25 } }, { projectId: 1, checkin: 2 });
  expect(listRules(db).map((r) => r.text)).toEqual(["max 25 words per slide"]);
  expect(getBrand(db).settings.maxWordsPerSlide).toBe(25);
  // undo via route → old rule active again, new one deleted
});
it("extractRules sends active rules with ids and returns the tool args", async () => { /* scriptedProvider; request system/user text contains `[#${old.id}] max 30 words per slide` */ });
it("PUT /api/studio/style rejects a bad color", async () => { /* 400 */ });
```

- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/colors.test.ts tests/studio/style.test.ts`.
- [ ] **Step 3: Implement the store, colors, rules and routes.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Add the style guide: brand kit, logo colors and remembered rules"`.

---

### Task 9: Slide templates and the renderer

**Files:**
- Create: `studio/templates/*` (see the file structure), `studio/create/presets.ts`, `studio/create/assetServer.ts`, `studio/create/render.ts`
- Test: `tests/studio/layouts.test.ts`, `tests/studio/render.test.ts` (`describe` with `beforeAll` bundling; timeout 180 s)

**Interfaces:**
- Consumes: `BrandKit` (Task 8), `Slide` (Task 1), `getImages`/`getAsset`
- Produces:
  - `LAYOUTS: Record<LayoutId, { slots: z.ZodObject; needsFigure: boolean; factual: boolean }>` in `studio/templates/layouts.ts`. Browser-safe, imported by the server.
    - `cover {hook: string; subhook?: string}` (factual: false)
    - `point {heading; body}`
    - `list {heading; items: string[] 2–5}`
    - `stat {value; label; context?}`
    - `quote {quote; attribution}`
    - `figure {heading?; caption}` (needsFigure)
    - `comparison {heading; left: {label; text}; right: {label; text}}`
    - `closing {cta: string; credits?: string}` (factual: false)
  - `PRESETS: Record<PresetId, { label: string; width: number; height: number; pdf: boolean }>` (values from Global Constraints)
  - `SlideProps = { slide: Pick<Slide, "n" | "layout" | "slots" | "take">; figureUrl: string | null; brand: { kit: BrandKit; logoUrl: string | null; headshotUrl: string | null; fontUrls: { heading?: string; body?: string } }; preset: { width: number; height: number }; isFirst: boolean; isLast: boolean }`
  - `serveFiles(files: Map<string, string>): Promise<{ base: string; close(): Promise<void> }>`: serves `GET /<key>` from the mapped path on 127.0.0.1, random port, correct content type, `access-control-allow-origin: *`
  - `getBundle(): Promise<string>`: memoized `bundle({ entryPoint: "studio/templates/index.ts" })`
  - `renderSlides(input: RenderInput): Promise<RenderedSlide[]>`, where `RenderInput = { slides: Slide[]; kit: BrandKit; preset: PresetId; outDir: string; scale?: number; resolveImage: (id: number) => string; resolveAsset: (id: number) => string }` and `RenderedSlide = { n: number; path: string; fit: FitReport }`. The resolvers return file paths, which the renderer serves through `serveFiles`. Calls `ensureBrowser()` once, then `selectComposition` and `renderStill` per slide (frame 0), writing `<outDir>/<preset>-<n>.png`.
  - `FitReport = { overflow: string[]; shrunk: string[]; figureTooSmall: boolean }`. The composition prints it as one `console.log("STUDIO_FIT " + JSON.stringify(report))`, collected with `onBrowserLog`.
  - `assemblePdf(pngPaths: string[], outPath: string): Promise<void>`: pdf-lib, one page per PNG, page size equal to the image's pixel size in points

Template rules:
- `theme.ts` is the only file in `studio/templates/` with color literals. It maps `kit.colors` to CSS variables `--primary`, `--accent`, `--surface`, `--text`, `--muted`.
- Logo, headshot and handle render according to `kit.placement`, using `isFirst`/`isLast`.
- `slide.take` renders in a box labeled "My take", with the accent left border.
- Sizes scale with `preset.width / 1080`.
- `useFit` steps the font size down by 4 % at a time, from the role's max to its min (headline 88→44 px, body 40→28 px, at width 1080). It holds a `delayRender` handle until it settles. Any slot still overflowing at the minimum size goes into `overflow`; any slot made smaller goes into `shrunk`.
- `figureTooSmall` means the figure's drawn box is under 30 % of the slide height, or the image's natural width is under 500 px.
- Fonts:
  - built-in fonts load with `@remotion/google-fonts/<Name>` `loadFont()`
  - uploaded fonts load with `new FontFace(...).load()` from `fontUrls` inside a `delayRender`

- [ ] **Step 1: Write the failing tests**

```ts
// layouts.test.ts
it("only theme.ts holds color literals", () => {
  for (const f of globSync("studio/templates/**/*.{ts,tsx}").filter((f) => !f.endsWith("theme.ts")))
    expect(readFileSync(f, "utf8")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
});
it("validates slots", () => expect(LAYOUTS.list.slots.safeParse({ heading: "x", items: ["a"] }).success).toBe(false));
// render.test.ts
it("renders a cover at the preset size", async () => {
  const [r] = await renderSlides({ slides: [cover], kit: DEFAULT_KIT, preset: "carousel-4x5", outDir, resolveImage, resolveAsset });
  expect(await sharp(r.path).metadata()).toMatchObject({ width: 1080, height: 1350 });
  expect(r.fit.overflow).toEqual([]);
});
it("reports overflow for text that cannot fit", async () => { /* point slide with body = "word ".repeat(400) → fit.overflow contains "body" */ });
it("renders previews at 0.4 scale", async () => { /* width 432 */ });
it("assembles a PDF with one page per slide", async () => { /* 2 PNGs → PDFDocument.load(...).getPageCount() === 2 */ });
```

- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/layouts.test.ts tests/studio/render.test.ts`.
- [ ] **Step 3: Ask the user before running `ensureBrowser()`.** The first run downloads Remotion's Chrome Headless Shell, about 100 MB.
- [ ] **Step 4: Build the templates, presets, asset server and renderer.** Remotion's bundler compiles TSX itself; templates must not import Node modules or anything under `server/`.
- [ ] **Step 5: Run to verify they pass.** Then look at the PNGs from the cover and point tests (Read the files) and check they look right.
- [ ] **Step 6: Commit.** Run `git commit -m "Add slide templates and render them to PNG and PDF"`.

---

### Task 10: Pipeline, part 1: project, source context, angles, script, trace check

**Files:**
- Modify: `server/report/trace.ts` (export `numbersIn(text: string): number[]`, which reuses `TOKEN` and the suffix multipliers)
- Create: `studio/create/context.ts`, `studio/create/angles.ts`, `studio/create/script.ts`, `studio/create/trace.ts`, `studio/create/projects.ts`, `studio/create/runner.ts`
- Modify: `studio/routes.ts`
- Test: `tests/studio/context.test.ts`, `tests/studio/slide-trace.test.ts`, `tests/studio/pipeline-script.test.ts`, extend `tests/report/trace.test.ts`

**Interfaces:**
- Consumes: the library store (Task 3), `getBrand`/`listRules`/`extractRules`/`applyExtracted` (Task 8), `LAYOUTS` (Task 9), `findUntracedNumbers` and `numbersIn`
- Produces:
  - `buildSourceContext(sources: Source[], passages: Passage[], images: SourceImage[], budgetChars = 150_000): { text: string; note: string | null }`
    - Each passage is written as `[P<id>] (<source title>, <section>) <text>`, and each image as `[I<id>] <caption> — <description>`.
    - Each source gets an equal share of the budget, and unused share passes on to the others. A source over its share keeps its passages in order until the share runs out.
    - `note` reads, for example, `"Read the first 140 of 310 passages of \"Paper title\"."`. It's null when nothing was cut.
  - `proposeAngles(provider, ctx: { sourceText: string; rules: Rule[]; settings: StudioSettings }, feedback?: { comment: string; previous: Angle[] }): Promise<Angle[]>`. Forced tool `propose_angles` with exactly 3 angles; `slideCount` is clamped to `settings.slideCount`.
  - `writeScript(provider, ctx: ScriptCtx, angle: Angle): Promise<Slide[]>`
    - `ScriptCtx = { sourceText; rules; settings; passageIds: Set<number>; imageIds: Set<number>; sources: Source[] }`
    - Forced tool `write_script`, args `{ slides: { layout; slots; figureImageId?: number; take?: string; claims: { text; kind; passageIds: number[] }[] }[] }`.
    - Validation:
      - an unknown layout, invalid slots, an unknown `figureImageId`, or a figure layout without a figure fails validation and triggers the one retry
      - passage ids not in `passageIds` are dropped from the claim
    - The first slide must be `cover` and the last `closing`, or validation fails.
    - The system prompt includes the rules, the words-per-slide limit, and the take guidance from Global Constraints.
    - The output goes through `checkSlides` and `withCredits`.
  - `withCredits(slides: Slide[], sources: Source[]): Slide[]`. Sets the closing slide's `slots.credits` to `"Sources: " + <title — authors (first 3, then "et al.")>` for each non-`mine` source, joined by `"; "`. No credits when every source is `mine`.
  - `checkSlides(slides: Slide[], passages: Map<number, Passage>): Slide[]`. Recomputes every claim's status; `kept` claims stay `kept`. A claim is `flagged`, with a `reason`, when any of these hold:
    - it has no passage ids (reason `"No source passage"`)
    - its numbers, or the numbers in the slide's non-take slot text, aren't found in its passages (`"Number not in source: 38%"`)
    - it's a `comparison` with fewer than 2 passage ids (`"Comparison needs a source for each side"`)
    - it's a `quote` whose text isn't found verbatim, ignoring case, whitespace and quote style, in a linked passage (`"Quote not found in source"`)

    A slide with a `factual` layout and no claims gets one synthetic flagged claim, text = the slide heading, reason `"No source passage"`.
  - Projects:
    - `createProject(db, { title?, sourceIds, modelId, presets? }): Project`. Default title: the first source's title; default presets: from settings. Starts in state `reading`.
    - `getProject(db, id)`, `listProjects(db)`
    - `setState(db, id, state, patch?)`
    - `getSlides(db, projectId)`, `saveSlides(db, projectId, slides)` (replaces all and renumbers 1…n)
    - `addUsage(db, id, usage)`
  - `runStage(deps: StudioDeps, projectId: number, stage: "angles" | "script" | "render"): Promise<void>`
    - One stage at a time per project (an in-process lock); a second call while one runs throws `BusyError`.
    - The stage sets a working state (`reading` | `scripting` | `rendering`) and `progress`, then on success the check-in state (`angles` | `script` | `review`).
    - On error it sets `failed`, with `failedFrom` = the stage's working state and `error` = the message.
  - Routes:
    - `POST /api/studio/projects`: validates that the sources exist and are `ready`, then starts `runStage(angles)` and returns the project
    - `GET /api/studio/projects`
    - `GET /api/studio/projects/:id`: project plus slides plus outputs
    - `POST /api/studio/projects/:id/angles {pick?: 0|1|2; comment?: string; more?: true}`
      - `pick` sets `chosenAngle`, records a check-in-1 row if `comment` is given, and starts `runStage(script)`
      - `comment` or `more` without `pick` stores the check-in, runs `extractRules` and `applyExtracted`, then re-proposes angles with `pieceOnly` (or "more angles") as feedback
      - the response includes `savedRules`

- [ ] **Step 1: Write the failing tests**

```ts
// context.test.ts
it("fits a huge source into the budget and says what it cut", () => {
  const { text, note } = buildSourceContext([big, small], [...bigPassages /* 400 × 1000 chars */, ...smallPassages], [], 150_000);
  expect(text.length).toBeLessThanOrEqual(150_000);
  expect(text).toContain(`[P${smallPassages.at(-1)!.id}]`);          // the small source is whole
  expect(note).toMatch(/^Read the first \d+ of 400 passages of "Big paper"\.$/);
});
// slide-trace.test.ts
it("flags a number that isn't in the linked passage", () => { /* passage "errors fell 31%" ; slide body "errors fell 38%" → flagged "Number not in source: 38%" */ });
it("traces 1.2万 against 12,000", () => { /* passage "12,000 users"; claim "1.2万 users" → traced */ });
it("flags a comparison with one side", () => {});
it("flags a misquoted quote and accepts curly quotes", () => {});
it("keeps a kept claim kept", () => {});
it("leaves the take unchecked", () => { /* take "I think 90% of teams skip this" → no flag */ });
// pipeline-script.test.ts (scriptedProvider, real DB, no rendering)
it("goes from sources to three angles to a traced script with credits", async () => {
  // project over an arXiv source (mine=false, authors 4) → state "angles", 3 angles
  // POST angles {pick:1} → state "script"; slides[0].layout "cover"; last slot credits "Sources: Paper — A, B, C et al."
});
it("drops a foreign passage id and flags the claim", async () => {});
it("retries once on an unknown layout, then fails the stage with the error", async () => {
  // both write_script turns use layout "banner" → state "failed", failedFrom "scripting", error /unknown layout/i
});
it("saves an 'always' comment as a rule and re-proposes angles", async () => {});
// trace.test.ts: expect(numbersIn("31% of 12,000 and 1.2万")).toEqual(expect.arrayContaining([31, 12000]))
```

- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/context.test.ts tests/studio/slide-trace.test.ts tests/studio/pipeline-script.test.ts tests/report/trace.test.ts`.
- [ ] **Step 3: Export `numbersIn` from `server/report/trace.ts`**, keeping `findUntracedNumbers`'s behavior. Then run `npx vitest run tests/report` (PASS).
- [ ] **Step 4: Build context, angles, script, trace, projects, runner and the routes.** Record each model call's usage with `addUsage`.
- [ ] **Step 5: Run to verify they pass.**
- [ ] **Step 6: Commit.** Run `git commit -m "Studio pipeline: angles, script and claim tracing"`.

---

### Task 11: Pipeline, part 2: check-in 2

**Files:**
- Modify: `studio/create/script.ts`, `studio/create/runner.ts`, `studio/routes.ts`
- Test: `tests/studio/checkin-script.test.ts`

**Interfaces:**
- Consumes: Task 10, `renderSlides` (Task 9)
- Produces:
  - `reviseSlides(provider, ctx: ScriptCtx, slides: Slide[], instruction: string, target: number[] | "all"): Promise<Slide[]>`
    - Forced tool `revise_slides`, which returns the full slide list.
    - With a `target` list, any non-target slide whose `layout`, `slots`, `take` or claim texts changed fails validation (one retry); after a second failure, the old slides are returned unchanged and the stage error says the revision was refused. A target slide may become 1–2 slides (split).
    - Validated like `writeScript`, then `checkSlides` and `withCredits`.
  - `renderPreviews(deps, projectId)`: renders the first preset at `scale: 0.4` to `studio_outputs` rows of kind `preview`, replacing old previews. It's run in the background after the script stage and after every script change. On a failure the error goes to `progress` and the state stays `script`; previews are optional.
  - Routes, all allowed only in state `script` (409 otherwise):
    - `PUT /api/studio/projects/:id/slides {slides}`: Yujian's direct edits (edit text, reorder, cut, add, swap the figure). zod-validated against `LAYOUTS`, then `checkSlides`, `withCredits`, save, and re-render previews.
    - `POST /api/studio/projects/:id/slides/:n/keep {claim: number}`: sets the claim to `kept` with `keptAt`
    - `POST /api/studio/projects/:id/comment {comment}`: stores a check-in-2 row, runs `extractRules`/`applyExtracted`, and applies `pieceOnly` with `reviseSlides(..., "all")`; returns `savedRules`
    - `POST /api/studio/projects/:id/approve`: 409 `{ error: "2 claims are still flagged", flagged: [{n, claim}] }` while any claim is flagged; otherwise starts `runStage(render)`
    - `GET /api/studio/projects/:id/previews/:n`
    - `GET /api/studio/passages/:id?modelId=`: the passage, plus `gloss` when the passage contains CJK (`/[぀-ヿ一-鿿]/`)
  - `glossPassage(provider, passage: Passage): Promise<string>`: a plain English translation. The text call has no tools. It's cached in `studio_passages.gloss` and generated on first request.

- [ ] **Step 1: Write the failing tests**
  - `GET /api/studio/passages/:id` on a Chinese passage calls the model once and returns the gloss; a second call uses the cache (the provider has 1 request). An English passage returns `gloss: null` with no model call.
  - Approve with a flagged claim gives 409 listing it. After `keep`, approve gives 200 and the state moves to `rendering` (stub `renderSlides` via deps).
  - A `PUT` that cuts slide 3 and edits slide 2's body to a number not in the source returns slides renumbered 1…n-1, with slide 2's claim flagged.
  - A comment "always end with a question; make slide 2 shorter" saves the rule "always end with a question", and calls `revise_slides` with an instruction containing "slide 2 shorter".
  - A `revise_slides` turn that rewrites a non-target slide is refused, and the original slides are kept.
  - `PUT` in state `angles` gives 409.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/checkin-script.test.ts`.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit.** Run `git commit -m "Studio check-in 2: edit, comment, keep flagged claims, approve"`.

---

### Task 12: Pipeline, part 3: render, self-review, check-in 3, recovery

**Files:**
- Create: `studio/create/review.ts`
- Modify: `studio/create/runner.ts`, `studio/create/projects.ts`, `studio/routes.ts`, `server/index.ts`
- Test: `tests/studio/pipeline-render.test.ts`

**Interfaces:**
- Consumes: `renderSlides`/`assemblePdf` (Task 9), `reviseSlides` (Task 11)
- Produces:
  - The render stage, for each preset in `project.presets`:
    1. Render every slide and collect `FitReport`s.
    2. Run `reviewSlides` and fix, up to 2 rounds. Each round revises only the problem slides through `reviseSlides(target=[n…])`, sets `changedInReview` on them, and re-renders only those.
    3. Store any leftover problems in `slide.issues`.
    4. Write PNG outputs, plus the PDF when `PRESETS[p].pdf`.
    5. Go to state `review`.
  - `reviewSlides(provider, slides: Slide[], pngs: { n: number; path: string; fit: FitReport }[], rules: Rule[], kit: BrandKit): Promise<{ n: number; issue: string }[]>`
    - **Deterministic issues come first and always count.** `fit.overflow` gives "Text doesn't fit: <slots>". `fit.figureTooSmall` gives "Figure too small to read". A missing logo, when placement isn't `none` and `logoAssetId` is null, gives "No logo uploaded" on slide 1; this one is only reported, never sent to revision.
    - **Then a vision check.** PNGs are downscaled to 540 px wide, with forced tool `review_slides` `{ problems: { n; issue }[] }`. The prompt asks it to check against the rules and the script; unknown `n` are dropped.
  - `recoverStudio(db): number`: on boot, any project in `reading`, `scripting` or `rendering` becomes `failed`, with `failedFrom` = that state and the error "Agent Hub stopped while this was running. Press Retry." Called from `server/index.ts`. Boot also calls `getBundle()` in the background (ignoring errors) to warm it up.
  - Routes:
    - `POST /api/studio/projects/:id/retry`: allowed only in `failed`; maps `failedFrom` reading→angles, scripting→script, rendering→render, and reruns that stage
    - `POST /api/studio/projects/:id/slides/:n/redo {comment}` (state `review`): check-in-3 row, rules, `reviseSlides(target=[n])`, re-render that slide (all presets), rebuild the PDF
    - `POST /api/studio/projects/:id/rerender {presets?}` (`review` or `done`): reruns the render stage, picking up the current style guide
    - `POST /api/studio/projects/:id/branch`: new project with the same sources, model and presets, starting at `runStage(angles)`
    - `POST /api/studio/projects/:id/finish` (review → done)
    - `GET /api/studio/projects/:id/outputs/:outputId`
    - `GET /api/studio/projects/:id/download`: a zip (fflate `zipSync`) of the current PNG and PDF outputs, named `<preset>/<n>.png` and `<preset>.pdf`

- [ ] **Step 1: Write the failing tests.** Inject a stub `renderSlides` that writes a tiny PNG and returns the fit reports set by the test, plus `scriptedProvider`.
  - An overflow on slide 2 in round 1 leads to `revise_slides` targeting `[2]`, a re-render of slide 2 only, `changedInReview` true, and state `review`.
  - An overflow that persists through 2 rounds stops; `slide.issues` contains "Text doesn't fit: body", and state is `review` (not `failed`).
  - The outputs hold n PNGs plus 1 PDF for `carousel-4x5`, and no PDF for `landscape`.
  - A render stub that throws "font failed to load" gives `failed`, `failedFrom` `rendering`. Retry reruns render and reaches `review`.
  - `recoverStudio` turns a `rendering` project into `failed`, with the "Press Retry" error.
  - Download returns a zip containing `carousel-4x5/1.png` and `carousel-4x5.pdf`.
  - Redo on slide 3 revises only slide 3.
  - Branch creates a project in `reading`/`angles` with the same source ids.
- [ ] **Step 2: Run to verify they fail.** Run: `npx vitest run tests/studio/pipeline-render.test.ts`.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run to verify they pass.** Then run `npm test` (the whole suite).
- [ ] **Step 5: Commit.** Run `git commit -m "Studio render, self-review, check-in 3 and recovery"`.

---

### Task 13: UI: Library and Style guide pages

**Files:**
- Create: `web/pages/Library.tsx`, `web/pages/StyleGuide.tsx`
- Modify: `web/App.tsx` (add rail entries `["library", "Library"], ["studio", "Studio"], ["style", "Style guide"]` after Publish), `web/api.ts` (types mirroring `studio/types.ts` and `BrandKit`)

**Interfaces:**
- Consumes: the library and style routes (Tasks 7, 8). Follow `PageHead`, `Status`, `ModelSelect`, `useApi` and `api` from the existing pages.

**Library page:**
- A link box with Add, an upload button and dropzone (PDF, Markdown, text and images), and a model picker used for image descriptions.
- A list showing title, kind, status (`Status` dot), date and the `mine` toggle.
- Reading sources poll every 2 s until they're no longer `reading`.
- Failed sources show their error and a Refresh button.
- Selecting a source shows its passages (with `P<id>` labels) and image thumbnails with descriptions; slide-worthy images are marked.
- Delete; a 409 shows "Used by: …".

**Style guide page:**
- **Brand kit:**
  - logo and headshot uploads with previews
  - "Sample colors from logo", with an error saying which roles weren't found
  - five color swatches with hex inputs, labeled by role (Primary, Accent, Background, Text, Muted)
  - font pickers (the built-in list or an uploaded font)
  - handles, own domains, and placement selects
  - When `colorsSampled` is false, show the line: "These are placeholder colors. Upload your logo and sample its blue, yellow and white."
- **Settings:** words per slide, slide count min and max, default presets.
- **Rules:** a list with inline edit and delete, an "Add rule" field, and each rule's origin ("from project X, check-in 2").

- [ ] **Step 1: Build both pages.**
- [ ] **Step 2: Verify them.** Run `npm run typecheck && npm run build` (PASS). Then start the app with the `run` skill, add a blog URL and an arXiv link, upload a logo, sample its colors, and add a rule. Take screenshots of both pages and check them.
- [ ] **Step 3: Commit.** Run `git commit -m "Library and Style guide pages"`.

---

### Task 14: UI: the Studio pages and their three check-ins

**Files:**
- Create: `web/pages/Studio.tsx` (project list plus New project), `web/pages/StudioProject.tsx`
- Modify: `web/App.tsx` (`#/studio`, `#/studio/:id`), `web/api.ts`

**Interfaces:**
- Consumes: the project routes (Tasks 10–12)

**New project:** pick ready sources from the library (multi-select with search), a title (optional), a model and the presets. Create opens the project.

**Project page.** The header shows sources, presets, and a stage tracker: Reading → Angles → Script → Render → Review. While the state is working, it polls `GET` every 1.5 s and shows `progress`. `failed` shows the error and a Retry button.

**Check-in 1 (`angles`):**
- three cards, each showing hook, audience, argument and slide count, with a Pick button
- a comment box and "More angles"
- `contextNote` shown above the cards when present

**Check-in 2 (`script`):**
- One row per slide: number, layout, editable slot fields, and the take (marked "My take") with a remove button. Each row has a preview thumbnail, the figure picker (the project's slide-worthy images first), and move up, move down, cut and add-after controls.
- Claims are listed under each slide. Each expands to its source passages, via `GET /api/studio/passages/:id`; a Chinese passage shows the original with its English gloss under it. A flagged claim is highlighted with its reason and a "Keep anyway" button.
- Save edits sends a `PUT`.
- A comment box sends a comment.
- Approve shows the 409's flagged list inline.

**Check-in 3 (`review` / `done`):**
- a slide strip per preset; issues and the "changed in review" mark show on their slides
- per slide, "Redo with a comment"
- PDF link, Download all, Re-render, Branch into a new angle, Finish

**Saved rules:** after any comment, "Saved to style guide: …" with Undo appears for each saved rule.

- [ ] **Step 1: Build both pages.**
- [ ] **Step 2: Verify the whole flow.**
  - Run `npm run typecheck && npm run build`.
  - Then, with the `run` skill and a real model, run a project over one arXiv paper and one of Yujian's blog posts all the way to `review`.
  - Check the PNGs and the PDF by looking at them: brand colors, logo and handle on the cover and closing slides, readable text, and credits naming the paper's authors.
  - Leave one comment containing an "always" rule and confirm it appears on the Style guide page.
- [ ] **Step 3: Commit.** Run `git commit -m "Studio pages with the three check-ins"`.

---

### Task 15: README and final check

**Files:**
- Modify: `README.md`. Add a short "Content studio" section covering: Library → Studio → Style guide, the one-time Chrome Headless Shell download, the Remotion license note from the spec, and that phase 1 makes PNG and PDF only. In "Not built yet", replace "carousel" with "animation (MP4/GIF), Rednote video sources, Chinese translation, voiceover".

- [ ] **Step 1: Update the README.**
- [ ] **Step 2: Run the full check.** Run `npm test && npm run typecheck && npm run build`. Expected: all pass. Report any failure with its output.
- [ ] **Step 3: Commit.** Run `git commit -m "Document the content studio"`.
