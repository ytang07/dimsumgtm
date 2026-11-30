# Content studio — design

Status: draft for approval, 2026-11-29. A new, separate part of Agent Hub. It reuses Agent Hub's models, keys, data folder and Chrome, but shares no code paths with collection, reports or posting.

## Intent

Yujian wants a content creator that does most of the work on its own. He hands it source material, such as his own blog posts, arXiv papers, sometimes a Rednote video, and often several of these together. It brainstorms what's worth saying and makes finished, on-brand content from it:

- image carousels, as PNG slides and a PDF
- animations, as MP4 and GIF
- later, voiceovers, as MP3 from ElevenLabs, mixed into the MP4

He wants a few check-ins, not a slide editor. It should **remember what he says about style and formats** so that each piece needs less steering than the last.

This is the "content pipeline" phase 4 named in `2026-11-27-agent-hub-design.md`. The posting design (`2026-11-28-posting-design.md`) is not involved. The studio's outputs are plain files that Yujian can download, or upload into a Publish draft by hand.

## Goals

1. **Source library.** Add a source by link or file. It's read once into stored text, images and metadata, and can be reused in any number of projects.
2. **Studio.** Pick one or more sources and get a finished carousel and animation. The only stops are three check-ins.
3. **Style guide** that remembers. It holds the brand kit (logo, headshot, colors, fonts, handle), plus rules Yujian states in his own words at any check-in. Every later piece follows both.
4. **Traceable claims.** Every claim on a slide links back to the source passage it came from.
5. **Self-review.** The studio looks at its own rendered slides and fixes layout problems before Yujian sees them.

## Non-goals

- Posting, scheduling, or a "send to Publish" button. Files only.
- A drag-and-drop slide or layout editor. Yujian steers with words; the studio does the layout.
- AI image generation. Slides are built from text, figures taken from the sources, and the brand kit.
- Sources beyond the four listed (blog, arXiv, uploaded files, Rednote video). YouTube, TikTok and podcasts are out for now.
- Multi-user use, sharing, and hosted rendering.

## Anti-goals (a failure even if it works)

- **A slide states something the sources don't say.** This covers numbers above all, but also results, quotes and attributions. Anything that isn't traceable is flagged at check-in 2, never slipped through.
- **Someone else's work goes out without credit.** A piece built on others' papers or videos always names them.
- **A rule Yujian gave is ignored.** The same correction should never be needed twice, and a forgotten rule is a bug.
- **Broken output:** text cut off or spilling past the slide, a figure too small to read, the wrong brand colors, a missing logo.
- **The studio quietly changes the brand.** Colors, fonts and the logo come only from the style guide.

## Constraints

- Same app, same process: Node, Fastify, React, SQLite, bound to 127.0.0.1. Data lives under `~/.agent-hub/studio/`.
- Models come from the existing registry (Claude or Azure OpenAI), through the existing `ModelProvider` interface. Choosing figures and self-review need a model with `vision`.
- **Remotion licensing:** checked 2026-11-29. Free for individuals and for for-profit companies of 3 people or fewer, commercial use included, with no sign-up or key. Yujian confirmed his companies have 1 or 2 people, so the free license covers all his content. Remotion 5.0 is announced to change the terms, so re-check before upgrading past v4.
- **Language:** English is the primary language. Sources may be in Chinese (Rednote, sometimes blogs). The studio reads them in their own language and writes English slides. Chinese output comes from a separate translate step (see "Translation").
- Rendering runs on this Mac, in headless Chrome. Rendering in the browser UI isn't used.
- **Brand assets:** the headshot and logo are in Yujian's Google Drive, and the brand colors are the logo's blue, yellow and white. The app can't read private Drive links. Yujian uploads the files on the style guide page, and the app keeps its own copies.

## Approaches

Decided with Yujian on 2026-11-29.

- **A. Slides as React components, rendered with Remotion. Chosen.**
  - The model writes slide content; fixed templates lay it out.
  - One set of templates (Remotion compositions) produces the PNGs, the MP4 and the GIF, and later carries the voiceover.
  - Text is always exact, and source figures are used as they are.
  - Costs: Remotion's packages and bundler, plus the license condition above.
- **B. The same slides as web pages, with browser animation captured frame by frame and encoded with ffmpeg.** No Remotion, but simpler motion, and it's harder to time against a voiceover. Rejected, since Remotion is free for Yujian.
- **C. An image model draws each slide.** Rejected: it gets words and numbers wrong, it redraws paper figures, and it can't keep claims traceable.
- **Library and studio as two parts.** Suggested by Yujian, and agreed. Sources get reused and mixed across projects, and the hardest input (Rednote video) is contained in the library. It can arrive later without touching the studio.

## Design

### Folder layout

A new top-level `studio/` folder, mounted into the existing server and UI:

```
studio/
  library/     source readers (blog, arxiv, file, rednote-video), source store
  create/      project pipeline: angles → script → render → review; style guide
  templates/   Remotion compositions and slide layouts (React)
  routes.ts    Fastify routes, registered from server/app.ts
web/pages/     Library.tsx, Studio.tsx, StyleGuide.tsx (new rail entries)
```

Shared code it imports from `server/`: the DB client, the model registry and providers, config and paths, and the browser runtime (only for Rednote).

### Source library

**What a source is:**
- title, kind, origin URL or file name, author(s), date, added_at
- clean text, split into numbered passages so claims can point at them
- images: figures, photos, video frames. Each has a caption or context, stored at `~/.agent-hub/studio/sources/<id>/`
- for video: the transcript with timestamps

**Readers:**

| Kind | How it's read |
|---|---|
| Blog post / web article | Fetch the page and extract the main article text and its images. Handles Yujian's blog and other ordinary article pages. |
| arXiv | Accept an abs, pdf or html link. Prefer arXiv's HTML version, which gives text, sections and figure images with captions. Fall back to the PDF: extract the text, and crop or render the figures. Store title, authors and arXiv id for credit. |
| Uploaded file | PDF, Markdown/text, or images (JPEG/PNG/WebP). Images are converted to PNG for the models. |
| Rednote video | **Later phase.** Download the video through the agent's signed-in Chrome (Rednote is already a connector). Extract the audio and transcribe it with timestamps. Sample key frames. Store the author's handle for credit. |

- **Image descriptions.** After reading, a vision model writes a one-line description of each image and flags which figures would make good slides. Descriptions are stored, so the studio never re-reads the raw source.
- **Dedupe.** Adding the same URL twice returns the existing source. **Refresh** re-reads it.
- **Library page.** A list of sources (search, kind, date). It shows each source's passages and images, and lets you add or delete sources.

### Style guide

Two parts, both stored in the DB and shown on one page:

1. **Brand kit (structured):**
   - logo, headshot, handle(s)
   - colors: seeded from the logo's blue, yellow and white, with exact values sampled from the logo file. *(My call: plus one near-black and one grey, for body text that's readable on white or yellow. They're shown in the kit like any other color, so Yujian can change them.)* The "brand colors only" check covers template elements (text, backgrounds, shapes), not source figures.
   - fonts: a heading font and a body font. Uploaded or chosen from a small built-in set.

   Templates read only from the brand kit. They never hard-code a color or font.
2. **Rules (free text, one per line):**
   - Examples: "max 25 words per slide", "always end with my handle and a question", "LinkedIn gets a 4:5 PDF", "no emoji", "cite papers as Author et al., Year".
   - Each rule records where it came from (which project and check-in) and when.
   - Every prompt in the pipeline gets the full rule list. Rules that map onto settings also set those settings, for example words per slide, aspect ratio per format, and slide count range.

**How it remembers:**
- At every check-in, Yujian's comment goes to the model. The model splits it into "just this piece" and "always".
- "Always" items are saved straight away as rules, with an inline "Saved to style guide: … (undo)".
- If a new rule conflicts with an old one on the same subject, the new one replaces it, and the old one is kept in history.
- Yujian can edit, delete or add rules on the page directly.

**Formats** are part of the style guide: named output presets with size, aspect ratio, slide-count range and outputs. Starting presets, which Yujian's rules then adjust:

| Preset | Size | Outputs |
|---|---|---|
| Carousel 4:5 (LinkedIn, Instagram) | 1080×1350 | PNGs + PDF. For LinkedIn, PNGs and MP4 are the main deliverables (MP4 from phase 2). See below. |
| Square | 1080×1080 | PNGs + PDF |
| Landscape (X) | 1600×900 | PNGs |
| Animation | same size as the carousel chosen | MP4 + GIF |

### Studio pipeline

A **project** holds its sources, the chosen preset(s), a model, and its state. The pipeline runs as a job with live progress. *(Builder's call: reuse the existing runs and step stream, or a small studio-specific one.)*

```
reading ─▶ angles ─▶ [CHECK-IN 1] ─▶ scripting ─▶ [CHECK-IN 2] ─▶ rendering ─▶ self-review ─▶ [CHECK-IN 3] ─▶ done
```

1. **Reading.** The model gets the sources' passages and image descriptions, plus the style guide. It finds the strongest ideas and how the sources relate: agreements, contrasts, and how Yujian's post builds on a paper.
2. **Check-in 1: angles.** Three angles, each with:
   - a hook line
   - who it's for
   - what the carousel would argue, in 2–3 lines
   - its likely slide count

   Yujian picks one, or replies in words ("like #2 but for engineers", "more angles"). "Pick #1 and continue" is one click.
3. **Scripting.** A slide-by-slide script. Each slide has:
   - a layout picked from the template set
   - its text, within the style guide's limits
   - an optional figure from the sources
   - **source links:** each claim lists the passage id(s) it rests on

   **What gets traced (agreed with Yujian):**
   - **Factual claims are always traced.** That means results, numbers, quotes, and "paper X found Y".
   - **Comparisons** ("A finds X, B disagrees") need a link to each side.
   - **Yujian's take:** hooks, framing and the "so what". These go in a `take` slot that is visibly his opinion and isn't traced.
   - **A take is optional.** Many pieces have none, and the studio shouldn't invent one to fill a slot. It offers a take when the angle calls for one, and Yujian can cut it at check-in 2.
   - **Chinese sources:** a claim from a Chinese passage shows the original passage plus an English gloss at check-in 2. The number check normalizes 万/亿/w the way `trace.ts` already does.

   A check like the one in `server/report/trace.ts` verifies two things. Every number on a slide must appear in a linked passage. Every slide that makes a claim must have at least one link. Failures are marked on the slide, not hidden.

   **Overriding a flag (my call).** At check-in 2, Yujian can keep a flagged claim one at a time with "Keep anyway". The override is recorded on that claim. Approval isn't blocked, but it can't happen while a flag is still unacknowledged. Each claim has a status: `traced`, `flagged` or `kept`.

   The last slide (or a credits line) names the sources' authors when they aren't Yujian. Yujian's own rules decide its exact form.
4. **Check-in 2: script.** Shows the script beside a rough preview of each slide. It's rendered quickly, as a still.
   - Each claim can be expanded to show its source passage, and flagged claims are highlighted.
   - Yujian can edit any line, reorder, cut or add slides, swap the figure, or comment in words. A comment is applied by the model, and any "always" parts are saved as rules.
   - "Approve" is one click.
5. **Rendering.** Each approved slide is rendered at full size for every chosen preset.
   - **PNG:** one per slide, rendered as a Remotion still.
   - **PDF:** the slide images in order. *(My call: built from the same PNGs, so it looks identical everywhere.)* **PNGs are the main deliverable for LinkedIn.** The posting work found no document/PDF option in LinkedIn's web composer (`docs/superpowers/notes/2026-11-28-composers.md`), and Publish rejects PDFs for LinkedIn. A LinkedIn carousel posts as a multi-image post. The PDF is for uploading by hand wherever documents are accepted, and for sharing.
   - **MP4:** each slide holds for a time based on its word count. Text and figures enter with simple, consistent motion (fade or slide-in, emphasis on key numbers), with transitions between slides. The motion style is part of the style guide, so rules like "slower" or "no zoom" apply.
   - **GIF:** made from the same composition, smaller (about 720 px wide, about 12 fps), and kept under 15 MB. *(Remotion can encode GIF itself; the builder can confirm this, or use ffmpeg.)*
6. **Self-review.** Before Yujian sees anything:
   - **Deterministic checks:**
     - text fits its box: templates measure overflow, shrink text within a minimum size, and flag what still doesn't fit
     - figures meet a minimum size
     - brand colors only
     - logo and handle present where the rules say
   - **Model check:** a vision model looks at every PNG against the style guide rules and the script, and lists problems.
   - The studio fixes what it can, with up to 2 rounds (re-flow text, change layout, split a crowded slide), and shows anything left over at check-in 3.
7. **Check-in 3: review.** Shows all finished files: a slide strip, the PDF, and players for the MP4 and GIF.
   - Yujian can redo a single slide with a comment, re-render, or download.
   - Comments feed the style guide as above.
   - Files are stored at `~/.agent-hub/studio/projects/<id>/out/`, with a "Download all" zip.

A project can be reopened later: change the preset, re-render after the style guide changes, or branch into a new angle.

### Templates

- **Slide layouts:** cover (hook plus headshot), point, list, big number/stat, quote, figure with caption, comparison, and closing (CTA, handle, credits).
- **Content model.** The model fills each layout's typed slots. It never writes markup or CSS.
- **Flexible size.** All layouts adapt to every preset size.
- **Built-in measuring.** Each layout measures its text, which the self-review uses.
- **Adding layouts later.** A new layout is a new React component plus its slot schema.

### Translation (later phase)

- **What it does.** On a finished project, the **Translate to Chinese** action makes a Chinese version alongside the English one.
- **The translated script.** It gets its own short check-in, shown with the English beside it.
- **Re-rendering.** The Chinese version is rendered with the same layouts.
- **Two copies of everything.** It keeps both language versions, with both sets of files.
- **Fonts.** The style guide holds a Chinese font pair.
- **Counting text.** Length rules for Chinese count characters, with a limit set separately from the English word limit.
- **Remembered rules.** Rules can apply to one language only, for example "Chinese: Simplified, no English hashtags".
- **Phase 1 readiness (my call).** Text measuring and wrapping are done by the browser at render time, not by counting spaces, so CJK fits through the same path later. Nothing Chinese-specific is built in phase 1.

### Voiceover (later phase; outline only)

- **ElevenLabs connector.** A `kind: "tool"` connector for ElevenLabs: API key in `.env.local`, voice chosen in the style guide.
- **Narration at check-in 2.** The script gets a narration line per slide, shown and edited at check-in 2.
- **Timing.** The MP3 is generated with word timings. Slide durations in the MP4 follow the audio, and the MP3 is delivered on its own too.
- **Cost.** Spend per project is shown.

### UI

New rail entries: **Library**, **Studio**, **Style guide**.

```
┌ Studio ─ "Agents that check their own work" ──────────────────────┐
│ Sources: [arXiv 2611.01234] [my blog: Eval loops]   Preset: 4:5   │
│ ● Reading ✓  ● Angles ✓  ● Script ◐  ○ Render  ○ Review           │
├───────────────────────────────────────────────────────────────────┤
│ Check-in 2 · Script                         [Approve] [Comment…]  │
│ 1 Cover   "Your agent graded its own homework"     [preview]      │
│ 2 Point   "Self-checks cut errors 38%" ⓘ p.4 §3.2  [preview]      │
│ 3 Figure  Fig. 2 — error rate by step              [preview]      │
│ …                                                                 │
│ Saved to style guide: "Never more than 7 slides"  (undo)          │
└───────────────────────────────────────────────────────────────────┘
```

## Phases

1. **Library and carousels:**
   - readers for blog, arXiv and uploaded files
   - style guide with the brand kit and remembered rules
   - the full pipeline with all three check-ins, output as PNG and PDF
2. **Animation:** MP4 and GIF from the same projects.
3. **Rednote video sources:** download, transcribe and take frames.
4. **Translation to Chinese.**
5. **Voiceover:** the ElevenLabs connector and narrated MP4.

*(My call:)*
- The first plan covers phase 1, as agreed with Yujian.
- Templates are built as Remotion compositions from the start, so phase 2 adds motion rather than rebuilding them.
- The style guide's schema includes the motion settings, but phase 1 doesn't use them yet.

## Left to the builder

- The libraries for article extraction, PDF text and figure extraction, and PDF assembly.
- The Remotion bundling setup, and whether it uses the installed Chrome or Remotion's own headless shell.
- The DB tables for sources, passages, images, projects, slides, style rules and brand kit. Follow the existing schema style.
- Whether pipeline progress reuses the existing runs and steps, or uses its own.
- Exact animation timings and GIF settings, within the limits above.
- Prompt wording for each stage.
