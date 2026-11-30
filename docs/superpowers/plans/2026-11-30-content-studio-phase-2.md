# Content Studio, Phase 2 (Animation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (chosen for this plan) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every studio project can also produce an MP4 and a GIF of its slides. Both come from the same Remotion templates as the PNGs, with simple motion that the style guide controls.

**Architecture:**
- **New composition.** `Deck` plays every slide in order using `@remotion/transitions`' `TransitionSeries`.
- **Motion.** Each slide's blocks enter through a `Reveal` wrapper driven by `useCurrentFrame()`. Outside a deck (in stills), `Reveal` renders the final state, so the PNGs don't change.
- **Timing.** Slide timing is a pure function of word count and the style guide's motion speed. It is shared by the composition's `calculateMetadata` and by the tests.
- **Rendering.** `renderMedia` renders the MP4 (h264, 30 fps) and the GIF (Remotion's own GIF codec, 24 fps composition with `everyNthFrame: 2`, so 12 fps at about 720 px wide).
- **Pipeline.** The render stage animates after the final stills are written. Redoing a slide at check-in 3 re-animates.
- **Outputs.** The MP4 and GIF are stored as `studio_outputs` rows of kind `mp4` and `gif`.

**Tech Stack:** As phase 1, plus `@remotion/transitions` (same exact version as `remotion`, 4.0.547).

**Spec:** `docs/superpowers/specs/2026-11-29-content-studio-design.md` (Studio pipeline step 5, MP4 and GIF; Formats table, Animation row; Phases, item 2).

## Global Constraints

- **Dependencies:** all `@remotion/*` packages and `remotion` stay on exactly 4.0.547 (`npm i -E`).
- **Database:**
  - One new migration, appended to `MIGRATIONS`. Never edit an existing one.
  - It rebuilds `studio_outputs` so `kind` allows `mp4` and `gif`, and adds a nullable `note` column.
  - It adds `studio_projects.animate integer not null default 1`.
  - Every query keeps filtering on `user_id = 'local'`.
- **Animation size:** the animation renders at the project's first preset size (spec: "same size as the carousel chosen").
- **MP4:**
  - h264, 30 fps.
  - Each slide holds `clamp(2.5 + 0.32 × words, 3.5, 9)` seconds × the speed factor: `slow` 1.3, `normal` 1, `fast` 0.8.
  - Transitions last 0.5 s, overlapping the slides on each side.
- **GIF:**
  - About 720 px wide (`scale = 720 / width`), 12 fps, looping forever.
  - It must be under 15 MB. If it's over, re-encode at 540 px wide. If it's still over, keep it and set the output's `note` to `"GIF is <n> MB, over the 15 MB target."`.
- **Motion settings** live in `StudioSettings.motion = { speed: "slow"|"normal"|"fast", entrance: "fade"|"rise"|"none", transition: "fade"|"slide"|"none", emphasis: boolean }`.
  - The default is `{ speed: "normal", entrance: "rise", transition: "fade", emphasis: true }`.
  - The same shape goes in `SettingsPatch` and the `extract_rules` tool, so "slower" or "no zoom" become settings.
- **Emphasis** means key numbers (the `stat` layout's value) pop in with a spring scale. `emphasis: false` means no scale motion anywhere, and nothing zooms.
- **Stills don't change:** frame 0 of the `Slide` composition must render exactly as in phase 1, because `Reveal` is static outside a deck.
- **Failures:** an animation failure never throws away the PNGs and PDF.
  - The render stage still reaches `review`.
  - The failure shows as a notice at check-in 3 (`progress` = `Animation failed: <message>`) with a "Make animation" button.
- **Brand rules:** templates still read colors and fonts only from the theme.

## Review Focus

1. **A redo while the animation renders.** The project lock already blocks it. The UI shows "Animating…" from `progress` and disables actions while the project is busy.
2. **A project created before phase 2.** It has `animate` = 1 and no mp4/gif rows. Check-in 3 offers "Make animation", which works without re-rendering the PNGs.
3. **A very long deck** (15 slides × 9 s). The GIF is over 15 MB → falls back to 540 px, then adds a note. It never fails the stage.
4. **`writeOutputs` deleting files.** It removes files no row points at. MP4/GIF rows must survive a PNG re-render, or be replaced by the fresh animation.
5. **The zip.** "Download all" includes `<preset>.mp4` and `<preset>.gif`.

---

### Task 1: Data — migration, motion settings, project `animate`, output kinds

**Files:** `server/db/schema.ts`, `studio/style/store.ts`, `studio/style/rules.ts`, `studio/types.ts`, `studio/create/projects.ts`, `web/api.ts`; tests in `tests/studio/schema.test.ts`, `tests/studio/style.test.ts`, `tests/studio/projects*.test.ts`.

**Interfaces produced:**
- `Motion` type, `DEFAULT_MOTION`, `StudioSettings.motion`. `mergeSettings` deep-merges `motion`.
- `SettingsPatch.motion` is a partial-able object, validated with enums.
- `Project.animate: boolean`. `createProject(db, { …, animate?: boolean })` defaults to true. `setAnimate(db, id, on)`.
- `Output.kind` gains `"mp4" | "gif"`, and `Output.note: string | null`.

- [ ] A migration test: after migrating, inserting an output of kind `mp4` with a note succeeds, and `studio_projects.animate` defaults to 1. Old rows are kept.
- [ ] Style test: `getBrand` returns the default motion. Saving `{ motion: { speed: "slow" } }` keeps the other motion fields. `SettingsPatch` rejects `speed: "warp"`.
- [ ] Implement, and add `motion` to the `extract_rules` tool schema with one prompt line: "motion is filled when a rule is about animation pace, entrances, transitions or zoom/emphasis".
- [ ] Commit.

### Task 2: Timing

**Files:** `studio/templates/timing.ts` (browser-safe), `tests/studio/timing.test.ts`.

**Interfaces:**
- `slideWords(slide): number` counts words in all text slots plus the take.
- `slideSeconds(slide, speed): number`.
- `deckTiming(slides, motion, fps) → { slideFrames: number[]; transitionFrames: number; total: number }`.
  - `total` = Σ slideFrames − transitionFrames × (n−1), with no transition frames when `transition === "none"`.

- [ ] Tests:
  - A 0-word slide gets 3.5 s.
  - A 40-word slide gets 9 s (capped).
  - `slow` is 1.3× `normal`.
  - The total for 3 slides at 30 fps with a fade equals the formula.
- [ ] Implement, test, commit.

### Task 3: Motion in the templates, and the Deck composition

**Files:**
- `studio/templates/motion.tsx`: `MotionProvider`, `Reveal`, `useEmphasis`.
- `Slide.tsx`: gains an optional `motion` prop.
- Layouts: wrap blocks in `<Reveal i={k}>`.
- `studio/templates/Deck.tsx` and `Root.tsx`, which registers `Deck` with `calculateMetadata` from `deckTiming`.
- Test: `tests/studio/render.test.ts` (real render).

**Decisions:**
- **`Reveal`.** Block `i` enters from frame `6 + 5i`, over 14 frames, scaled by speed. `fade` changes opacity only. `rise` adds `translateY` from 40·s px to 0. `none` shows the block immediately.
  - It uses transforms and opacity only, never layout properties, so fit measurement is unaffected.
- **Emphasis.** The stat value springs in with scale 0.85 → 1, and only when `emphasis` is on.
- **Fit inside a deck.** Each slide fits its own text when its sequence mounts, using the existing `useFit`. A deck ignores `STUDIO_FIT` lines.
- **`DeckProps`:** `{ slides: SlideProps[]; motion: Motion; fps: number }`.
  - Each `SlideProps` carries its own `isFirst`/`isLast`, as in the stills.
  - Transitions: `fade()`, `slide({ direction: "from-right" })`, or no transition.

- [ ] Test: `renderStill` of `Slide` at frame 0 still reports fit (the existing tests pass unchanged).
- [ ] Test: `renderStill` of `Deck` at a frame inside slide 2 produces a PNG.
- [ ] Test: `selectComposition` for `Deck` returns `durationInFrames === deckTiming(...).total`.
- [ ] Implement, test, commit.

### Task 4: `renderAnimation`

**Files:** `studio/create/render.ts`, `studio/library/add.ts` (`StudioDeps.animate?`), `tests/studio/render.test.ts`.

**Interfaces:**
- `AnimationInput = Omit<RenderInput, "scale"> & { motion: Motion; onProgress?: (p: number) => void }`.
- `AnimationResult = { mp4: string; gif: string; gifNote: string | null }`.
- `renderAnimation(input): Promise<AnimationResult>` writes `<preset>.mp4` and `<preset>.gif` into `outDir`.
- `AnimateFn` is injectable through `StudioDeps.animate`.
- The two render passes report progress as 0–0.8 for the MP4 and 0.8–1 for the GIF.

- [ ] Test (real render, 2 short slides): both files exist. The MP4 starts with an `ftyp` box. The GIF starts with `GIF89a` and is under 15 MB.
- [ ] Implement:
  - Shared file collection with `renderSlides`.
  - `renderMedia` with `codec: "h264"`.
  - Then `codec: "gif"` with the composition selected at fps 24, `everyNthFrame: 2`, `numberOfGifLoops: 0`, `scale: 720/width`.
  - The size check, with the 540 px fallback and the note.
- [ ] Commit.

### Task 5: Pipeline and routes

**Files:** `studio/create/runner.ts`, `studio/create/routes.ts`, `tests/studio/pipeline-render.test.ts`, plus a new `tests/studio/animation-pipeline.test.ts`.

**Decisions:**
- **`animate(deps, projectId)`** runs inside the caller's lock:
  - progress `Animating (n%)`
  - renders into staging
  - moves the files into `out/`
  - replaces the mp4/gif rows (preset = `presets[0]`, gif `note`)
  - clears progress
- **On failure,** it sets progress to `Animation failed: <msg>` and does not throw.
- **The render stage** calls it after `writeOutputs` when `project.animate`, then reaches `review`.
- **`redoSlide`** calls it too when `animate`, and when mp4 rows exist or `animate` is on.
- **`writeOutputs`** keeps the existing mp4/gif files and rows.
- **New route `POST /api/studio/projects/:id/animate`:**
  - Allowed only in `review` or `done`, and only when idle.
  - Sets `animate = 1`, then runs `animate` in the background under `exclusive`.
  - Returns the project. A busy project gets 409.
- **Output serving:** `video/mp4` and `image/gif`.
- **Zip:** adds `<preset>.mp4` and `<preset>.gif`.
- **Project creation:** `POST /projects` accepts `animate`.
- **Project detail:** reports `busy: isBusy(id)`.

- [ ] Tests, using a fake `deps.animate`:
  - The render stage records the mp4 and gif rows and ends at review.
  - An animate failure still ends at review with the `Animation failed` progress.
  - `animate: false` skips it.
  - A redo replaces the files.
  - `POST /animate` is 409 when busy and 409 at `script`.
  - Download includes both files.
  - A PNG re-render keeps the mp4 file.
- [ ] Implement, test, commit.

### Task 6: UI

**Files:** `web/components/studio/ReviewCheckin.tsx`, `web/components/studio/NewProject.tsx`, `web/components/studio/StyleSettings.tsx`, `web/pages/StudioProject.tsx` (poll while busy), `web/api.ts`, `web/styles.css`.

- **New project:** a checkbox "Also make an animation (MP4 + GIF)", default on.
- **Check-in 3:**
  - An "Animation" section with a `<video controls loop muted playsInline>` for the MP4, the GIF as an `<img>`, the GIF note if there is one, and download links.
  - While `progress` starts with "Animating", it shows that text with `role="status"`, and actions are disabled.
  - Otherwise there's a "Make animation" or "Re-make animation" button. An `Animation failed` progress shows as a warning notice.
- **Style guide:** a "Motion" group with three selects (speed, entrance, transition) and an emphasis checkbox, saved through the existing settings PUT.
- **Polling:** the project page keeps polling while `busy` is true.

- [ ] Typecheck + build, then check in the app.
- [ ] Commit.

### Task 7: Docs and end to end

- [ ] README studio section: animation outputs and motion settings.
- [ ] Real run: on a temp `AGENT_HUB_HOME`, animate the ReAct project. Check that the MP4 plays, the GIF is under 15 MB, and the PNGs are unchanged.
- [ ] Commit.
