# Content Studio Formats (Infographic, Animated Diagrams, Platform Sizes) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A studio project makes a carousel, a one-page infographic and an animated-diagram video by default, at platform sizes (4:5, 3:4, 9:16 for video only). It follows Yujian's point-count and take rules and puts his face on the cover. The phase 2 text-slide animation is replaced.

**Architecture:**
- **The carousel pipeline stays as it is.** Two new stages follow it:
  - `deriving`: the model writes an infographic spec and up to 3 diagram specs from the approved script and the sources.
  - `producing`: renders, self-review with up to 2 fix rounds, and outputs.
- **An optional check-in** (`carousel` state) can sit between them.
- **Infographics** are a Remotion still (`OnePager`).
- **Diagrams** are specs (nodes, edges, groups, steps). `elkjs` lays them out on the server per size. They're rendered as a Remotion video (`DiagramVideo`) through the phase 2 `renderMedia` plumbing.

**Tech Stack:** As phases 1–2, plus `elkjs` (exact pin). Remotion stays at 4.0.547.

**Spec:** `docs/superpowers/specs/2026-11-30-content-studio-formats-design.md` (and `2026-11-29-content-studio-design.md` for everything it doesn't change).

## Global Constraints

**Presets**

| id | size | serves | PDF |
|---|---|---|---|
| `carousel-4x5` | 1080×1350 | carousel, infographic, diagram | yes |
| `carousel-3x4` | 1080×1440 | carousel, infographic, diagram | yes |
| `shorts-9x16` | 1080×1920 | diagram | no |
| `square` | 1080×1080 | carousel | yes |
| `landscape` | 1600×900 | carousel | no |

Labels: `4:5 · Instagram, LinkedIn`, `3:4 · RedNote`, `9:16 · YouTube Shorts`, `Square`, `Landscape`.

**Defaults**
- New default presets: `["carousel-4x5", "carousel-3x4", "shorts-9x16"]`. The migration replaces a stored `defaultPresets` of exactly `["carousel-4x5"]` with these.
- New projects default to `formats = { carousel: true, infographic: true, diagram: true }` and `pauseAfterCarousel = false`.
- Each format renders at the ticked presets that serve it. Creating a project fails (400) when a ticked format has no ticked preset that serves it.

**Carousel rules**
- `list` has exactly 3 items.
- The new `grid` layout has `{ heading, cells: [{ label, text }] × exactly 4 }`.
- **Take rule.** `comparison` (and the infographic's points block) reports `contentShare`. If `contentShare < 0.6` at any rendered size and there's no take, it gets the fix problem `"Comparison leaves room: add My take"` (infographic: `"Leaves room: add My take"`).
- **Cover:** headshot circle at 38% of slide width.
  - Report-only `"No headshot uploaded"` when the kit has no headshot.
  - `placement.headshot` now governs the closing slide only.

**Diagrams**
- Up to 3 per project. Each has ≤ 12 nodes, 2–8 steps, labels ≤ 6 words, edge labels ≤ 3 words, captions ≤ 18 words.
- Node `kind` ∈ `input | process | model | tool | store | output | actor | decision`.
- Every node label must match words in the figure's caption or description, or in a passage. Unmatched: `"Not in the figure or text: <label>"` (a fix problem).
- Step captions are claims (traced / flagged / kept).

**Video**
- Each diagram plays: a 2 s title card, then its steps (2.5 s + 0.3 s per caption word, × speed factor), then a 3 s full hold.
- Diagrams are joined by the style guide's transition. The video ends on a 2.5 s outro card (handle, headshot, logo).
- An MP4 is made per diagram preset (h264, 30 fps).
- The GIF covers the first diagram only, at the first ticked of `carousel-4x5` / `carousel-3x4`. It keeps phase 2's limits: 720 px, then 540 px; 12 fps; 15 MB, with a note when over.

**Staleness**
- Any change to slides after deriving sets `derivedStale = true`. Check-in 3 then shows "The infographic and diagrams were made from an earlier script" and an Update action that re-derives and re-produces.
- Nothing re-derives on its own.

**Kept as is**
- Brand colors and fonts come only from the theme.
- Every model call uses `callTool` (forced tool, zod, one retry).
- Data lives under `config.studioDir`, and every query filters `user_id = 'local'`.
- One new migration, appended.

**Old projects**
- `formats.carousel = true`, `formats.diagram = animate`, `infographic = false`.
- Old mp4/gif rows (`format = 'slides'`) show as "Earlier slide animation" until replaced.
- Saved slides aren't re-validated. The new counts apply to model and editor writes.

## Review Focus

1. **A redraw that adds a box not in the figure** (the main anti-goal). It's flagged, goes into the fix rounds, and any left over shows at check-in 3 with the original figure beside it. Pinned in Task 7.
2. **A diagram-only or infographic-only project** (carousel unticked). The script is still written and approved at check-in 2. No carousel PNGs or PDF are rendered, and deriving runs right after approval. Pinned in Task 4.
3. **A slide redo after deriving.** It sets the stale notice, and Update re-derives. Nothing re-derives silently. Pinned in Task 4.
4. **A wide diagram at 9:16** (6 parallel nodes). It scales down to the minimum label size, then gets the `"Diagram too dense"` fix problem. It never overflows the frame silently. Pinned in Task 8.
5. **A phase 2 project opened at check-in 3** (it has an `animate` flag, slide-animation rows, and no specs). It loads, offers "Make infographic and diagrams", and shows the earlier animation. Pinned in Task 1 and Task 11.

---

### Task 1: Data: presets, formats, project fields, diagrams table, migration

**Files:**
- `server/db/schema.ts`
- `studio/types.ts`
- `studio/create/presets.ts`
- `studio/create/projects.ts`
- `studio/style/store.ts`
- `web/api.ts`
- Tests: `tests/studio/formats-data.test.ts`

**Interfaces produced:**
- `PresetId` adds `"carousel-3x4" | "shorts-9x16"`.
- `PRESETS[id]` gains `formats: Format[]` and `label`.
- `type Format = "carousel" | "infographic" | "diagram"`.
- `presetsFor(presets: PresetId[], f: Format): PresetId[]`
- `ProjectState` adds `"carousel" | "deriving" | "producing"`.
- `Project` gains:
  - `formats: Record<Format, boolean>`
  - `pauseAfterCarousel: boolean`
  - `derivedStale: boolean`
  - `diagramNote: string | null`
- `Project` drops `animate`. Kept in the DB, it's read only by the migration.
- `createProject(db, { …, formats?: Partial<Record<Format, boolean>>, pauseAfterCarousel?: boolean })` throws `ProjectInputError` on:
  - no format ticked: `"Pick at least one format."`
  - a format with no serving preset: `"<Format> needs a size that serves it."`
- `setStale(db, id, stale)`
- `setFormats(db, id, formats)`
- `Output.kind` adds `"infographic" | "diagram-still"`.
- `Output` gains `format: "carousel" | "infographic" | "diagram" | "slides" | null`. The `slides` value marks phase 2 animation rows.
- `getInfographic` / `saveInfographic(db, projectId, spec | null)`, stored as JSON on the project.
- `getDiagrams` / `saveDiagrams(db, projectId, Diagram[])`, in table `studio_diagrams`:
  - `id`, `project_id` (cascade), `n`, `spec` json, `source_image_id`, `issues` json
- The `Diagram` and `Infographic` types live in `studio/types.ts` (shapes in Tasks 5 and 7). Declare them in this task with those exact shapes.

**Migration (appended):**
- Adds `formats text`, `pause_after_carousel integer not null default 0`, `derived_stale integer not null default 0`, `infographic text`, `diagram_note text` to `studio_projects`.
- Backfills `formats` from `animate`.
- Creates `studio_diagrams`.
- Rebuilds `studio_outputs` with:
  - `kind` check `('png','pdf','preview','mp4','gif','infographic','diagram-still')`
  - a new `format text` column
  - existing mp4/gif rows getting `format = 'slides'`, png/pdf rows `'carousel'`, previews null
- Rewrites `studio_brand.settings.defaultPresets` from exactly `["carousel-4x5"]` to the new three, using `json_set` where `json_extract(settings,'$.defaultPresets') = '["carousel-4x5"]'`.

- [ ] Test on a DB built at the previous `user_version`, with a phase 2 project (`animate = 1`, mp4/gif rows) and saved settings `defaultPresets = ["carousel-4x5"]`. After the migration:
  - formats = `{carousel: true, infographic: false, diagram: true}`
  - the mp4 row has `format = 'slides'`
  - defaultPresets is the new three
  - a second settings row with `["square"]` is untouched
- [ ] Test `createProject`:
  - the defaults
  - only `shorts-9x16` with carousel ticked → `ProjectInputError("Carousel needs a size that serves it.")`
  - nothing ticked → `"Pick at least one format."`
- [ ] Test `presetsFor(["carousel-4x5","shorts-9x16","square"], "diagram")` → `["carousel-4x5","shorts-9x16"]`.
- [ ] Implement. Update `web/api.ts` mirrors. Typecheck. Commit.

### Task 2: Carousel rules: 3-item list, grid layout, take rule measuring

**Files:**
- `studio/templates/layouts.ts`
- `studio/templates/layouts/Grid.tsx` (new)
- `studio/templates/layouts/Comparison.tsx`
- `studio/templates/Slide.tsx`
- `studio/templates/fit.ts`
- `studio/create/script.ts` (prompt)
- `studio/create/review.ts`
- `web/components/studio/slots.ts` (the editor's slot fields for `grid`)
- Tests: `tests/studio/layouts.test.ts`, `tests/studio/render.test.ts`, `tests/studio/pipeline-render.test.ts`

**Decisions:**
- `FitReport` gains `contentShare: number | null`.
  - A layout opts in by putting `useContentBox()` (exported from `fit.ts`) on its content wrapper.
  - The share is the wrapper's natural content height (the sum of its children's heights plus gaps, not the flex-stretched box) divided by the height of Slide's content area. That area is the `flex: 1` middle region, which today excludes the header row, take and footer.
  - Only `comparison` (and the infographic, in Task 6) uses it. Everything else reports null.
- Prompt lines:
  - "A one-column list has exactly 3 points. Four points go in a grid (2×2). Two points are never enough: make it a comparison."
  - "A comparison of two things with short sides gets a take underneath: what the two mean together."
- `review.ts`:
  - `TAKE_NEEDED = "Comparison leaves room: add My take"`
  - `deterministicIssues` adds it when `layout === "comparison" && !take && fit.contentShare != null && fit.contentShare < 0.6`. It takes the per-preset fits, and any preset under 0.6 counts.
- The new `Grid` layout doesn't use `Reveal`. The slide animation is removed in Task 4.

- [ ] Tests:
  - The `list` schema rejects 2 and 4 items. `grid` accepts exactly 4 cells.
  - Rendering a comparison with one-line sides reports `contentShare < 0.6`. With long sides it reports `≥ 0.6`.
  - Pipeline: a comparison whose fit reports 0.4 at one of two presets gets `TAKE_NEEDED`, and the fix round adds a take.
  - A grid slide renders without overflow at 4:5 and 3:4.
- [ ] Implement, test, commit.

### Task 3: Face cover

**Files:**
- `studio/templates/layouts/Cover.tsx`
- `studio/templates/Slide.tsx`
- `studio/create/review.ts`
- Tests: `tests/studio/render.test.ts`, `tests/studio/pipeline-render.test.ts`

**Decisions:**
- The cover takes `headshotUrl` through `LayoutProps`, as a circle of diameter `0.38 × width`.
  - Portrait sizes put it above the hook. Landscape puts it beside the hook, on the left.
  - A 6·s accent ring.
  - The small footer headshot is hidden on the cover.
- `NO_HEADSHOT = "No headshot uploaded"` is report-only and attached to slide 1.

- [ ] Tests:
  - A cover with a headshot renders a circle region whose center pixel matches the headshot fixture color, at 4:5 and 3:4.
  - Without a headshot, review reports `NO_HEADSHOT` and no fix round runs for it.
- [ ] Implement, test, commit.

### Task 4: Pipeline restructure: formats, pause, deriving/producing shell, staleness

**Files:**
- `studio/create/runner.ts`
- `studio/create/routes.ts`
- `studio/create/projects.ts`
- Tests: `tests/studio/pipeline-formats.test.ts` (new; reuses the stub helpers from `pipeline-render.test.ts`, which move to `tests/studio/helpers.ts`)

**Interfaces:**
- `Stage` adds `"derive"`, which covers deriving then producing.
- `StudioDeps` gains `derive?` and `produce?` hooks for tests:
  - `deriveFormats(deps, project, note?)` writes the infographic and diagram specs (Tasks 5 and 7 fill it in).
  - `produceFormats(deps, project)` renders and reviews them (Tasks 6 and 9).
  - Until those tasks land, both are no-ops that write nothing.
- The render stage renders carousel presets only (`presetsFor(presets, "carousel")`), and only when `formats.carousel` is true. After it:
  - with `pauseAfterCarousel` → `setState("carousel")`
  - otherwise it runs derive in the same stage, so the states are `deriving` then `producing`, then `review`
- With `formats.carousel` false: approve → derive straight away.
- With neither infographic nor diagram ticked: render → `review`, as today.
- `POST /projects/:id/continue { comment? }`:
  - only in state `carousel`
  - extracts rules from the comment (check-in 4)
  - stores `diagramNote` = pieceOnly
  - starts derive
- `POST /projects/:id/derive`:
  - only in `review` / `done` when idle
  - clears `derivedStale`
  - starts derive
  - This is "Update infographic and diagrams" and "Make infographic and diagrams".
- `redoSlide`, the script edit (PUT) and a re-render with changed slides all `setStale(true)` when any infographic or diagram spec exists.
- `RETRY` maps `deriving` and `producing` to `"derive"`.
- `recoverStudio` covers `deriving` and `producing`.
- Delete phase 2's slide animation in full: `animateProject`, `startAnimation`, the `/animate` route, `setAnimate`, `renderAnimation`, `Deck.tsx`, `motion.tsx` and the `Reveal` wrappers in the layouts, `templates/timing.ts`, and `tests/studio/animation.test.ts` / `timing.test.ts`. The ReviewCheckin animation section goes too, until Task 10.
  - Keep the generic `renderMedia` plumbing (the GIF size fallback and progress) as a helper in `render.ts` for Task 9: `renderVideo(compositionId, inputProps, { outDir, name, gif?: { props, firstWidth } })`.
  - `Root.tsx` keeps only `Slide` until Tasks 6 and 9 add compositions.
  - Stills must stay pixel-identical when `Reveal` is removed. Add a test that renders each layout and compares its raw buffer against PNGs rendered at the start of this task, saved under `tests/fixtures/stills/`.

- [ ] Tests, with stub derive and produce hooks:
  - Default formats: approve → `deriving` → `producing` → `review`, with derive called once with the slides.
  - `pauseAfterCarousel`: approve → `carousel`. `/continue` with "focus the diagram on the loop" stores that note and reaches `review`.
  - Carousel unticked: no carousel render calls, and derive runs.
  - A redo after derive sets `derivedStale`. `/derive` clears it and calls derive again.
  - `/continue` at `review` → 409. `/derive` while busy → 409.
  - Retry after a failure in `deriving` resumes derive.
  - A project from the phase 2 migration fixture loads at `review` with `formats.diagram` true and no specs.
- [ ] Implement, test, commit.

### Task 5: Infographic spec and deriving

**Files:**
- `studio/create/infographic.ts` (new)
- `studio/create/trace.ts`
- Tests: `tests/studio/infographic-derive.test.ts`

**Interfaces:**
- `Infographic = { title: string; subtitle: string | null; points: InfoPoint[]; stat: { value: string; label: string; claims: Claim[] } | null; take: string | null; credits: string | null; issues: string[] }`
- `InfoPoint = { label: string; text: string; claims: Claim[] }`
- `points.length` is 3 (one column) or 4 (2×2). The layout follows from the count.
- `deriveInfographic(provider, ctx: ScriptCtx, slides: Slide[], note: string | null): Promise<Infographic>`
  - It uses `callTool` with the tool `write_infographic`.
  - It gets the approved slides with their claims and passage ids, plus the sources' text, rules and note.
  - The prompt: condense to one page, at most 120 words in total, the 3/4 rule, the take rule, claims citing only passage ids already cited by the slides.
- `checkInfographic(info, passages): Infographic` reuses the claim tracing in `trace.ts` (factor out `traceClaim(claim, passages, text)`). It keeps `kept` claims as they are.
- `withCredits` is reused for `credits`.

- [ ] Tests:
  - A scripted provider answer with 3 points traces numbers. A point whose number isn't in its passage is flagged.
  - 2 points → invalid, then a retry, then `ToolFailedError`.
  - Credits name non-mine sources.
- [ ] Implement, test, commit.

### Task 6: OnePager template, render, review, outputs, redo

**Files:**
- `studio/templates/OnePager.tsx` (new)
- `studio/templates/Root.tsx`
- `studio/create/render.ts`
- `studio/create/runner.ts` (`produceFormats`, infographic part)
- `studio/create/review.ts`
- `studio/create/routes.ts`
- Tests: `tests/studio/render.test.ts`, `tests/studio/pipeline-formats.test.ts`

**Decisions:**
- Generalize `renderSlides`' setup (`withSlides`) to `withBrand(input, fn)`, which collects brand files plus any image ids.
- `renderInfographic({ info, kit, preset, outDir, resolveAsset }) → { path, fit }`, written to `<preset>-infographic.png`.
- Layout, top to bottom:
  - a title band (primary background, logo, title, subtitle)
  - the points block: 3 rows, or a 2×2 grid; each point is a number or label chip plus text, and it reports `contentShare`
  - an optional stat strip (accent)
  - an optional take box (as on slides)
  - a footer with a small headshot, handle and credits
- It uses the same `useFit`.
- Review is deterministic: fit, `"Leaves room: add My take"` when `contentShare < 0.6` and no take, and the no-logo and no-headshot checks. Then a vision review (`review_infographic`, one image per preset, at 540 px).
- Up to 2 fix rounds go through `reviseInfographic(provider, ctx, info, instruction)`, which is the same tool with the current spec and the problems.
- Outputs: `kind 'infographic'`, `format 'infographic'`, one row per infographic preset. They're written through staging like the PNGs.
- `POST /projects/:id/infographic/redo { comment }`:
  - at `review` only
  - extract rules (check-in 3), revise, re-render, review the fit only
  - synchronous under the lock, like the slide redo
- The infographic's flagged claims can be kept: `POST /projects/:id/infographic/keep { point: number | "stat" , claim: number }`, which sets `kept`.

- [ ] Tests:
  - A real render of 3-point and 4-point infographics at 4:5 and 3:4: correct sizes and no overflow for typical text.
  - A short 3-point spec reports `contentShare < 0.6`.
  - Pipeline: produce writes one infographic row per infographic preset. A fit overflow triggers one revision. Redo re-renders. Keep clears a flag.
- [ ] Implement, test, commit.

### Task 7: Diagram specs: redraw and invented flows, label check

**Files:**
- `studio/create/diagrams.ts` (new)
- `studio/create/labels.ts` (new)
- Tests: `tests/studio/diagram-derive.test.ts`, `tests/studio/labels.test.ts`

**Interfaces:**
- `Diagram = { n: number; title: string; sourceImageId: number | null; nodes: DNode[]; edges: DEdge[]; groups: DGroup[]; steps: DStep[]; issues: string[] }`
- `DNode = { id: string; label: string; kind: NodeKind; group: string | null; passageIds: number[] }`
- `DEdge = { from: string; to: string; label: string | null }`
- `DGroup = { id: string; label: string }`
- `DStep = { nodeIds: string[]; edgeIds: number[] /* indexes into edges */; caption: string; claim: Claim }`
- `deriveDiagrams(provider, ctx: ScriptCtx, slides: Slide[], images: SourceImage[], note: string | null, vision: boolean): Promise<Diagram[]>`
  1. A `plan_diagrams` call picks 1–3 diagrams: `{ title, sourceImageId | null, focus }`. It chooses among slide-worthy images whose description reads as a structure, and favors those over invented flows.
  2. A `write_diagram` call per diagram:
     - For a redraw with `vision`, the parts carry the figure PNG (at 1024 px max) plus its caption and description.
     - Without vision, it uses the text only and adds the issue `"Drawn from the figure's description; this model can't see images"` (report-only).
- Validation (zod plus cross-checks inside `parse` so a bad answer is retried):
  - unique node ids
  - edges reference nodes
  - steps reference nodes and edges
  - every node appears in at least one step
  - the limits from Global Constraints
- `checkLabels(d, { figureText, passages }): string[]` (labels.ts):
  - Normalize: lowercase, strip punctuation, crude singularize (trailing `s`/`es`), drop stopwords.
  - A label passes when every remaining word appears in the figure's caption plus description (for a redraw) or in any passage linked from the node, or else from any source passage.
  - It returns `"Not in the figure or text: <label>"` for each failure.
- Step claims are traced like slide claims (`traceClaim`).
- `saveDiagrams` stores the specs, with issues.

- [ ] Tests:
  - `checkLabels` passes "Reasoning traces" against "reasoning trace", passes "LLM" against "the LLM", and fails "Planner module" when the figure says only "Thought / Action / Observation".
  - Derive with a scripted provider: a plan for 2 diagrams (one redraw, one invented) gives 2 specs. The redraw request includes an image part.
  - A spec whose edge references a missing node is retried.
  - A redraw label not in the figure comes back as an issue.
  - With `vision` false, there's no image part and the note is present.
- [ ] Implement, test, commit.

### Task 8: Diagram layout with elkjs

**Files:**
- `package.json` (`npm i -E elkjs@<latest 0.x>`)
- `studio/create/layout.ts` (new)
- Tests: `tests/studio/layout.test.ts`

**Interfaces:**
- `layoutDiagram(d: Diagram, size: { width: number; height: number }): Promise<Laid>`
- `Laid = { scale: number; nodes: { id; x; y; w; h }[]; groups: { id; x; y; w; h }[]; edges: { points: [number, number][] }[]; dense: boolean }`
- Coordinates are in frame pixels, inside the diagram area. That area is the frame minus an 88·s side padding, a top title band of 160·s, and a bottom caption band of 260·s.

**Decisions:**
- **Algorithm:** ELK `layered`, `elk.direction: DOWN`, orthogonal edge routing. Groups are compound nodes with label padding.
- **Node size from label:** `w = clamp(chars × 0.55 × font + 2 × pad, 220·s, 420·s)`, with wrapping to two lines when needed. `font = 34·s`.
- **Fitting:** `scale = min(1, areaW / graphW, areaH / graphH)`.
  - If `font × scale < 22·s`, then `dense = true`, and `scale` is clamped so the font stays at 22·s.
  - The layout is then centred.
- **Problem text:** `"Diagram too dense"`, which goes into the fix rounds in Task 9 (the revision merges or drops nodes).

- [ ] Tests:
  - A 4-node chain at 1080×1920 gets scale 1, nodes inside the area, and increasing y.
  - 6 parallel nodes under one parent at 1080×1350 aren't dense. 12 nodes in a 4-wide grid with long labels at 1080×1350 are dense.
  - Group bounds contain their nodes.
  - Layout is deterministic: same input, same output.
- [ ] Implement, test, commit.

### Task 9: DiagramVideo composition, rendering, review and outputs

**Files:**
- `studio/templates/diagram/DiagramVideo.tsx`
- `studio/templates/diagram/Diagram.tsx`
- `studio/templates/diagram/timing.ts`
- `studio/templates/Root.tsx`
- `studio/create/render.ts` (`renderDiagramVideo` and `renderDiagramStill`, built on Task 4's `renderVideo`)
- `studio/create/runner.ts` (`produceFormats`, diagram part)
- `studio/create/review.ts` (`reviewDiagrams`)
- Tests:
  - `tests/studio/diagram-render.test.ts` (real renders)
  - `tests/studio/pipeline-formats.test.ts`
  - The GIF cases from the deleted `animation.test.ts` move here.

**Interfaces:**
- `DiagramVideoProps = { diagrams: { d: Diagram; laid: Laid }[]; brand; preset; motion: Motion; fps: number }`
- `diagramTiming(diagrams, motion, fps) → { segments: { kind: "title" | "step" | "hold" | "outro"; diagram: number; step?: number; frames: number }[]; total }`
- `renderDiagramVideo({ diagrams, kit, preset, outDir, motion, resolveAsset, onProgress, gif: boolean }) → { mp4: string; gif: string | null; gifNote: string | null }`
  - The GIF covers diagram 1 only: compose with `diagrams.slice(0, 1)` and no outro.
- `renderDiagramStill({ diagram, laid, …, preset, outDir }) → path`: the final frame of one diagram, with every step shown.

**Decisions:**
- **Drawing:**
  - Boxes are rounded rects. Fill and stroke come from the kind:
    - process, model: primary fill, surface text
    - tool, store: surface fill, accent stroke
    - input, output, actor: surface fill, text stroke
    - decision: a diamond-cornered rect, accent fill
  - Groups get a muted dashed outline and a label at the top-left.
  - Edges are SVG polylines from the ELK points, with an arrowhead.
- **A step's motion:**
  - its boxes enter with the style guide's entrance (fade or rise; `none` means they're just there)
  - each new edge draws over 12 frames with `strokeDashoffset`
  - when emphasis is on, a dot travels each new edge over 18 frames
  - earlier boxes go to 55% opacity, and the current step's boxes get an accent glow
  - the caption shows in the bottom band, with the step number in the form "2 / 5"
- **Title card:** the diagram title, plus "Redrawn from <source title>, Fig." or "How it works".
- **Outro:** logo, headshot circle, handles.
- **Joining:** diagrams are joined with `TransitionSeries` and the style guide's transition. Keep the `@remotion/transitions` dependency when Task 4 deletes `Deck`.
- **Self-review per diagram:**
  - deterministic: label issues from Task 7, `dense` from layout
  - vision (`review_diagrams`): the final-frame still at the first diagram preset, plus the original figure for a redraw. It asks for missing or extra boxes, wrong arrows and unreadable labels. With no vision, it's skipped with the existing skipped note.
  - up to 2 fix rounds with `reviseDiagram(provider, ctx, d, problems)` (the same `write_diagram` tool, given the current spec)
- **Outputs:**
  - an `mp4` per diagram preset (`format 'diagram'`)
  - one `gif`
  - a `diagram-still` per diagram at the first diagram preset, used for check-in 3
  - The rows replace earlier `format IN ('diagram', 'slides')` rows and their files, moved in from a staging folder.
- **Redo:** `POST /projects/:id/diagrams/:n/redo { comment }` revises that diagram, re-reviews its fit and labels, and re-renders the whole video in the background under the lock, with "Making the video (n%)" as progress. It returns at once with `busy: true`.
- **Keep:** `POST /projects/:id/diagrams/:n/steps/:i/keep` sets the step claim to kept.

- [ ] Tests:
  - A real render of a 2-diagram, 9:16 video: the MP4 exists and its duration in frames equals `diagramTiming.total`.
  - The GIF is under 15 MB, 720 wide, at about 12 fps.
  - A still of the final frame shows every node (pixels in each node's rect are not the background).
  - Pipeline with stub renders:
    - produce writes mp4 rows for 4:5, 3:4 and 9:16, one gif, and stills
    - a dense diagram triggers one `write_diagram` revision
    - a redraw-label issue left after 2 rounds shows on the diagram
    - redo returns busy and then replaces the files
    - the phase 2 `slides`-format rows are removed after the first diagram video
- [ ] Implement, test, commit.

### Task 10: UI: new project, check-in 3a, check-in 3 tabs, presets

**Files:**
- `web/components/studio/NewProject.tsx`
- `web/components/studio/ReviewCheckin.tsx` (split into `CarouselReview.tsx`, `InfographicReview.tsx` and `DiagramReview.tsx`)
- `web/components/studio/CarouselCheckin.tsx` (new, check-in 3a)
- `web/components/studio/StageTracker.tsx`
- `web/pages/StudioProject.tsx`
- `web/components/studio/StyleSettings.tsx`
- `web/api.ts`
- `web/styles.css`

**Decisions:**
- **New project:**
  - format checkboxes (Carousel, Infographic, Animated diagram), all on
  - preset checkboxes with platform labels, each showing which formats it serves
  - "Check in after the carousel" (off)
  - The client mirrors the server's 400 for a format with no serving size, and disables Create.
- **Stage tracker:** Reading, Angles, Script, Render, (Carousel check-in), Formats, Review.
- **Check-in 3a:** the carousel strip and actions, a textarea "Anything for the infographic and diagram?", and "Continue".
- **Check-in 3**, in sections Carousel · Infographic · Diagrams:
  - Carousel: as today.
  - Infographic: an image per preset, its points with claims (`Claims` component, Keep anyway), issues, and "Redo with a comment".
  - Each diagram: its still next to the original figure (for a redraw), steps with captions and claims, issues, and "Redo with a comment".
  - Video: an `<video>` per preset, and the GIF.
  - A stale notice with "Update infographic and diagrams". For a project with no specs, "Make infographic and diagrams".
  - "Earlier slide animation", shown while `format 'slides'` rows exist.
- **Polling** continues while `busy` (already in place).
- [ ] Typecheck plus build. Check in the app on the e2e home: Task 11 drives it.
- [ ] Commit.

### Task 11: README and end to end

- [ ] README studio section: formats, sizes, the pause option, the point and take rules, the face cover, diagrams (redraw vs flow), the GIF rule. Remove the phase 2 slide-animation paragraph.
- [ ] Real run on a temp `AGENT_HUB_HOME`, with the Azure model and a headshot fixture:
  - ReAct (arXiv 2210.03629) with the defaults.
  - Check that:
    - the cover has the face
    - a comparison slide has a take, or fills more than 60%
    - lists have 3 items
    - the infographic at 4:5 and 3:4 is readable
    - at least one diagram is redrawn from the paper's Figure 1, with its labels matching the figure
    - the MP4 plays at all 3 sizes
    - the GIF is under 15 MB
  - Then redo a slide: the stale notice shows, and Update re-derives.
- [ ] Open the phase 2 e2e project: it loads, shows the earlier animation, and "Make infographic and diagrams" works.
- [ ] Commit.
