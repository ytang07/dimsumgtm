# Diagram Carousels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (chosen) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Diagrams become carousel content: the main carousel carries the strongest diagram's build-up, and every diagram (up to 5) becomes its own post — cover, build-up, closing — with a matching video.

**Architecture:** Diagram slides are stills of the existing `DiagramVideo` composition in new still modes (cover, a step, closing), so slides and videos share one drawing and one ELK layout. A diagram's slides are rendered once as its "deck"; the main carousel interleaves diagram 1's step slides after `placeAfter`. Diagrams are planned and checked before the carousel renders.

**Tech Stack:** As the formats plan.

**Spec:** `docs/superpowers/specs/2026-11-30-diagram-carousels-design.md` (+ `2026-11-30-content-studio-formats-design.md`).

## Global Constraints

- Up to **5** diagrams per source (`MAX_DIAGRAMS = 5`).
- Spec additions: `hook` (≤ 20 words, untraced), `answer` (≤ 25 words) with `answerClaim` (traced, keepable), `placeAfter` (diagram 1 only; a script slide number, else null).
- Deck = `[cover, step 1 … step k, closing]`; deck slide numbers 1 … k+2. The main carousel uses diagram 1's step slides (2 … k+1) after script slide `placeAfter` (end of the deck before closing when null or out of range).
- Diagram slides: the diagram area is the video's (`diagramArea`), so it fills ≥ 65% of a 4:5 or 3:4 slide; slide heading 56 px and caption 32 px at 1080 wide.
- Outputs: kind `diagram-slide` (deck PNGs), with a new column `diagram_n`; post PDFs are `kind 'pdf', format 'diagram'`; videos and GIFs carry `diagram_n`; `diagram-still` moves from `slide_n` to `diagram_n`. Video files are named `<preset>-diagram-<n>.mp4` / `.gif`; deck PNGs `<preset>-diagram-<n>-<i>.png`; post PDFs `<preset>-diagram-<n>.pdf`.
- Order: approve → deriving (plan + check diagrams and infographic) → rendering (carousel slides + diagram 1's deck + merged PDFs) → optional pause → producing (other decks + PDFs, a video per diagram per video size, a GIF per diagram at the first feed size, the infographic) → review.
- Continue's comment (pause) revises the infographic and diagrams 2…N only.
- Diagram redo: revise → fit check → background re-make of that diagram's deck, PDF and videos (and the main PDFs for diagram 1).
- Zip: main `carousel-4x5/01.png …` in merged order; posts `diagram-<n>/<preset>/01.png`, `diagram-<n>/<preset>.pdf`, `diagram-<n>/<preset>.mp4|gif`.
- Everything else from the formats plan holds (one appended migration, theme-only colors, `callTool`, staging before `out/`).

## Review Focus

1. **`placeAfter` pointing past the last slide or at the closing slide** → the build-up goes just before the closing slide, never after it. (Task 4)
2. **Redoing a script slide that shifts slide numbers after deriving** → the build-up still sits after the same slide content or, if that slide is gone, before the closing; the stale notice shows. (Task 4)
3. **A phase 3 project (one combined video, no decks) opened at check-in 3** → loads; old rows show; Update/Make re-makes in the new shape. (Task 1, Task 7)
4. **Five diagrams × three video sizes** → progress keeps moving and a failure in one render fails the producing step with a retry, leaving earlier files in place. (Task 5)
5. **Continue with a comment when there is only one diagram** → only the infographic is revised; nothing errors. (Task 5)

---

### Task 1: Data — spec fields, limits, output columns, migration

**Files:** `studio/types.ts`, `studio/create/projects.ts`, `studio/create/diagrams.ts` (`MAX_DIAGRAMS`), `server/db/schema.ts`, `web/api.ts`; tests `tests/studio/diagram-carousels-data.test.ts`.

- `Diagram` gains `hook: string; answer: string; answerClaim: Claim; placeAfter: number | null`. `getDiagrams` fills defaults for older specs: `hook = title`, `answer = last caption`, `answerClaim = last step's claim`, `placeAfter = null`.
- Migration: rebuild `studio_outputs` with kind check adding `'diagram-slide'` and a `diagram_n integer` column; move `diagram-still` rows' `slide_n` into `diagram_n`.
- `Output` gains `diagramN: number | null`. `replaceOutputs` rows accept `diagramN`.
- [ ] Tests: migration on a formats-era DB (a diagram-still with slide_n 2 → diagram_n 2); old spec defaults; MAX_DIAGRAMS 5 accepted by the plan schema.
- [ ] Implement, commit.

### Task 2: Planning hooks, answers and placement

**Files:** `studio/create/diagrams.ts`; tests `tests/studio/diagram-derive.test.ts`.

- `plan_diagrams`: up to 5; the first listed is the strongest and gets `afterSlide` (a slide number from the approved carousel).
- `write_diagram`: adds `hook`, `answer`, `answerPassageIds`. Prompt: the post tells a story — the hook says why it matters, the first step poses one clear question, steps reveal evidence, the answer closes it.
- `answerClaim` traced with `traceClaims`; `reviseDiagram` keeps a kept answer claim when its text is unchanged; `placeAfter` carried from the plan (validated against slide numbers; otherwise null).
- [ ] Tests: hook/answer stored; `placeAfter` from `afterSlide` on diagram 1 only; an unknown slide number becomes null; 5 diagrams planned; a too-long hook retried.
- [ ] Implement, commit.

### Task 3: Diagram slides (still modes) and deck rendering

**Files:** `studio/templates/diagram/DiagramVideo.tsx`, `studio/templates/diagram/Diagram.tsx`, `studio/templates/diagram/DeckParts.tsx` (cover, closing), `studio/create/render.ts`; tests `tests/studio/diagram-render.test.ts`.

- `DiagramVideoProps.still` becomes `{ index: number; part: "final" | "cover" | "step" | "closing"; step?: number }`; `"final"` keeps today's behaviour.
- A step slide is the scene at the end of step `step` (its boxes in, earlier dimmed, current highlighted), with slide text sizes (heading 56·s, caption 32·s, "2 / 5" label).
- Cover: primary background, Yujian's headshot circle, the hook, the diagram title as a small label, handle. Closing: the answer, handle, logo, credits.
- `renderDiagramDeck({ diagram, note, credits, kit, preset, outDir, resolveAsset }) → string[]` (cover, steps, closing in order; files `<preset>-diagram-<n>-<i>.png`). `renderDiagramVideo` takes `name` for its files.
- [ ] Tests: a 2-step diagram renders a 4-slide deck at 4:5 with the right sizes; the step-1 slide shows step 1's boxes and not step 2's (pixel check inside the boxes' rects); cover shows the headshot.
- [ ] Implement, commit.

### Task 4: Pipeline order, decks and the main carousel's build-up

**Files:** `studio/create/runner.ts`, `studio/create/formats.ts`; tests `tests/studio/pipeline-formats.test.ts` (+ deps hooks `renderDiagramDeck`).

- Deriving: plan infographic and diagrams, then `checkDiagrams(…, "full")`.
- Rendering: carousel slides as today, then diagram 1's deck at each carousel preset (rows `diagram-slide`, `diagram_n 1`, `slide_n` = deck position), then each carousel PDF from `mainSequence` (script PNGs with diagram 1's step slides after `placeAfter`).
- `mainSequence(outputs, diagrams, preset)`: the build-up goes after the slide numbered `placeAfter` when it exists and isn't the closing slide; otherwise just before the closing slide.
- Re-render (rerender flag) also re-makes diagram 1's deck and the merged PDFs.
- [ ] Tests: approve → deriving → rendering → producing → review; the carousel PDF has script slides + k build-up pages in order; placeAfter at the closing slide or out of range lands before the closing; a slide redo keeps the build-up in place and sets stale.
- [ ] Implement, commit.

### Task 5: Producing posts and per-diagram videos; Continue's comment

**Files:** `studio/create/formats.ts`, `studio/create/routes.ts`; tests `tests/studio/pipeline-formats.test.ts`.

- Producing: decks for diagrams 2…N at each carousel preset + a PDF per diagram per preset; a video per diagram per video preset (`<preset>-diagram-<n>.mp4`); a GIF per diagram at the first feed size; the infographic. Rows replaced per kind with `diagram_n`. Earlier combined-video rows (no `diagram_n`) are removed.
- Continue's comment revises the infographic and diagrams 2…N (`reviseDiagram` + fit check) before producing.
- [ ] Tests: 2 diagrams → 2 decks, 2 post PDFs per carousel preset, 2 videos per video preset, 2 GIFs; Continue's comment reaches `write_diagram` for diagram 2 only and `write_infographic`; a one-diagram project with a comment revises only the infographic.
- [ ] Implement, commit.

### Task 6: Diagram redo, keeps and download

**Files:** `studio/create/routes.ts`, `studio/create/formats.ts`; tests `tests/studio/pipeline-formats.test.ts`.

- Diagram redo re-makes that diagram's deck, PDF and videos in the background, plus the main PDFs for diagram 1.
- `POST /diagrams/:n/answer/keep` keeps the answer claim.
- Zip layout per Global Constraints.
- [ ] Tests: redo of diagram 2 re-renders only diagram 2's deck and videos; redo of diagram 1 rebuilds the main PDF; answer keep; zip names.
- [ ] Implement, commit.

### Task 7: UI

**Files:** `web/components/studio/ReviewCheckin.tsx`, `web/components/studio/FormatsReview.tsx`, `web/components/studio/CarouselCheckin.tsx`, `web/api.ts`, `web/styles.css`.

- Carousel strips (check-in 3 and 3a) show diagram 1's build-up in place, marked "Diagram 1".
- Each diagram post: hook, strip per size with its PDF, videos and GIF, the original figure, steps and the answer with claims, issues, redo.
- Old combined-video rows show under "Earlier video".
- [ ] Typecheck + build; check in the app during Task 8. Commit.

### Task 8: README and a real run

- [ ] README: diagram posts, build-ups in the main carousel, per-diagram videos.
- [ ] Real run on ReAct and Tree of Thoughts: main carousel with a build-up, 2+ diagram posts, per-diagram videos; look at the slides.
- [ ] Commit.
