# Content studio: formats (infographic, animated diagrams, platform sizes): design

Follows `2026-11-29-content-studio-design.md` (phases 1 and 2 are built). This design changes what the studio makes. Everything in the first design still applies unless it's changed here.

## Intent

Yujian saw phase 2's output: carousel slides with their text animated into a video. His verdict:
- **The carousel** is fine.
- **Text-heavy material** works best as a **one-page infographic**.
- **The animation** should explain *how something works*: an **architectural or flow diagram**.
  - It's redrawn from the source's own diagram when there is one.
  - Otherwise it's built as a flow diagram from the text.
  - Several diagrams can play in one video.
- He also set rules for how many points a slide carries, asked for his face on every cover, and named the platform sizes he posts to.

## Goals

1. **One project, three formats.** By default, a project makes all of these:
   - a **carousel**
   - a **one-page infographic**
   - an **animated diagram video**

   Any of them can be unticked at creation.
2. **Platform sizes:**

   | Size | Platforms | Carousel | Infographic | Diagram video |
   |---|---|---|---|---|
   | 4:5, 1080×1350 | Instagram, LinkedIn | yes | yes | yes |
   | 3:4, 1080×1440 | RedNote | yes | yes | yes |
   | 9:16, 1080×1920 | YouTube Shorts | no | no | yes |

   The existing Square and Landscape carousel presets stay available.
3. **The carousel leads.** The infographic and the diagrams are made after the carousel's check-in 2, from the approved script, so they reuse claims that are already traced.
4. **Optional pause.** A per-project option, **"Check in after the carousel"**, stops after the finished carousel, before the other two are made.
5. **Point counts and takes** on carousel slides (Yujian's rules):
   - A one-column list has **3** points.
   - A two-column layout has **4** points, as a 2×2 grid.
   - Two points are never enough.
   - **A comparison of two things:** if the two sides fill **more than 60%** of the card's height, no take is needed. If they fill less, a **"My take"** box goes at the bottom.
6. **The cover shows Yujian's face:** a large headshot on every carousel's cover.
7. **Diagrams are redrawn, not panned.**
   - A source diagram is rebuilt as boxes and arrows in brand colors and animated step by step.
   - A source without one gets a flow diagram built from the text.

## Non-goals

- Narration and voiceover (still a later phase). **Note from Yujian (2026-11-30):** a YouTube Shorts (9:16) video needs an ElevenLabs voiceover to be finished; until the voiceover phase ships, the 9:16 MP4 is silent and not ready to post to Shorts.
- 9:16 carousels or infographics.
- Copying a source figure's exact positions. The layout is automatic per size.
- Diagrams inside the carousel. They're video only. Slide figures still exist, as source images.
- Translation (unchanged: later phase).

## Anti-goals

- **A redraw that misstates the paper.** A box or arrow that isn't in the original figure or the text, shown as if it were the paper's architecture.
- **A video that's a slideshow of text.** That's what's being replaced.
- **An infographic that needs a tap to read.** At 4:5 and 3:4 the whole page shows in the feed.
- **A two-point slide with nothing to fill it,** or an invented take on a comparison that already fills the card.

## Constraints

- Everything from the first design still holds: traced claims, brand-kit-only colors and fonts, forced tool calls validated with zod, Remotion 4.0.547 exact, data under `~/.agent-hub/studio/`, and one appended migration.
- One new dependency: **`elkjs`** (Eclipse Layout Kernel), exact-pinned. It runs on the server; nothing new goes into the browser bundle.
- Reading a source figure needs a vision model. With a non-vision model, diagrams come from the text and figure descriptions only, with a note saying so.

## Approaches (diagram video)

Yujian picked **A**.

- **A. The diagram as data, laid out automatically per size (chosen).**
  - The model writes a structured diagram: boxes, arrows, groups, and steps with captions.
  - ELK computes a layout for each video size.
  - Remotion draws it in brand colors and animates it step by step.
  - One format covers both redrawn and invented diagrams, fits every size, can be edited in plain terms, and lets each box carry source links.
- **B. Mermaid code, rendered and then animated.** Rejected. Brand styling is limited, the layout doesn't adapt to 9:16, and animating Mermaid's generated SVG is brittle.
- **C. Copy the figure's coordinates.** Rejected. Model coordinates are unreliable, wide figures don't fit 9:16, and it can't produce invented flows.

## Design

### Presets and formats

- **Presets.** Add `carousel-3x4` (1080×1440, PDF) and `shorts-9x16` (1080×1920, video only).
  - Each preset says which formats it serves: `formats: ("carousel" | "infographic" | "diagram")[]`.
  - `carousel-4x5` and `carousel-3x4` serve all three. `square` and `landscape` serve carousel only. `shorts-9x16` serves diagram only.
  - *(My call: the labels name the platforms, e.g. "4:5 · Instagram, LinkedIn", "3:4 · RedNote", "9:16 · YouTube Shorts".)*
- **A project** stores:
  - `formats: { carousel, infographic, diagram }`, all true by default
  - its `presets`
  - `pauseAfterCarousel`, default false
- **Each format renders at the ticked presets that serve it.**
  - The style guide's default presets become `["carousel-4x5", "carousel-3x4", "shorts-9x16"]`.
  - New projects pick these up. Existing settings that were saved explicitly are left alone.
  - *(My call: a project with only the diagram ticked still needs the carousel script as its basis. The carousel script is always written and approved at check-in 2. When "carousel" is unticked, its slides just aren't rendered.)*
- **Phase 2's text-slide animation is removed from the pipeline.**
  - The `animate` flag becomes `formats.diagram`.
  - The `Deck`, `Reveal` and timing code is deleted where nothing uses it.
  - The motion settings (speed, entrance, transition, emphasis) carry over to diagrams: entrance applies to boxes, transition applies between diagrams, and emphasis is the travelling pulse plus the current step's highlight.

### Pipeline

```
reading ─▶ angles [CI1] ─▶ scripting ─▶ script [CI2] ─▶ rendering (carousel + self-review)
   ─▶ (pauseAfterCarousel? ─▶ carousel [CI3a] ─▶ Continue)
   ─▶ deriving (infographic spec + diagram specs) ─▶ producing (render + self-review) ─▶ review [CI3] ─▶ done
```

- **New states:** `deriving` and `producing` are working states; `carousel` is a check-in.
- **With the pause off,** check-in 3 shows all three formats together.
- **With the pause on:**
  - **Check-in 3a** shows the finished carousel with the existing redo, re-render and branch actions, plus a comment box: "Anything for the infographic and diagram?"
  - **Continue** goes on. The comment is passed to deriving, and its "always" parts become rules as usual.
  - Check-in 3 then shows everything.
- **Retry** works for each new working state, as it does today.
- **Redo with a comment at check-in 3:**
  - for a slide (as today)
  - for the infographic (one model revision, then a re-render)
  - for one diagram (a revised spec, then a re-render of the video)
- **"Make again"** buttons re-render without a model call, for example after a style change.
- **When the carousel changes after the others exist** *(my call)*:
  - A slide redo or script change marks the infographic and diagrams **out of date**, with a notice and one **"Update infographic and diagrams"** action, which re-derives and re-renders them.
  - Nothing is re-derived automatically, because that would spend model calls on every small slide fix.
  - A re-render with new presets renders the formats at the new sizes from their existing specs.

### Carousel changes

- **Layouts:**
  - `list` takes exactly **3** items.
  - A new `grid` layout has a heading and exactly **4** cells (2×2), each with a short label and text.
  - `comparison` stays at two sides.
  - The script prompt states the point rules, and the zod schemas enforce the counts. Two points become a comparison or are expanded.
- **The 60% take rule:**
  - The comparison template reports `contentShare`: the height of its heading plus both sides, as a share of the slide's content area. That area is everything between the header row and the footer.
  - In self-review, a comparison with `contentShare < 0.6` and no take is flagged "Comparison leaves room: add My take". That's a fix problem, so the revision adds a take.
  - A take on a comparison with `contentShare ≥ 0.6` isn't flagged. Yujian may keep one.
  - The script prompt also tells the model to write a take for a two-sided comparison whose sides are short.
  - *(My call: "card" means the slide's content area, not the whole slide, so the header and footer don't count against the 60%.)*
  - *(My call: a take belongs to the slide, not to one size. So the slide is flagged when the comparison is under 0.6 at **any** carousel size it renders at.)*
- **Cover:**
  - It's redesigned around a large headshot: a circle about 38% of the slide's width, with the hook beside or under it depending on the aspect.
  - The cover has `headshot` placement whatever `placement.headshot` says. That setting now governs only the closing slide.
  - If no headshot has been uploaded, self-review reports "No headshot uploaded" (report-only, like the missing logo). The cover then renders without the photo.

### Infographic

- **Spec (model output, zod):**
  - `title` and an optional `subtitle`
  - `points`: 3 (one column) or 4 (2×2), each `{ label, text, claims }`
  - an optional `stat`: `{ value, label, claims }`
  - an optional `take`
  - `credits`
- **Claims use the carousel's traced passages.** The same trace check runs, and a flagged claim can be kept at check-in 3 like a slide claim.
- **Deriving:** the model condenses the approved carousel script and its claims into the spec. The infographic uses the same 3-or-4 rule.
- **Take rule** *(my call)*: the template reports the points block's share of the page's content area. If that's under 0.6 at any infographic size and there's no take, the infographic is flagged "Leaves room: add My take", which is a fix problem.
- **Composition:** `OnePager`, at each infographic preset.
  - Its layout is a title band (with the logo), the points block, a stat strip, a take box, and a footer with a small headshot, handle and credits.
  - It uses the same fitting and measuring as slides.
- **Self-review:** the text-fit check plus a vision check, with up to 2 fix rounds, as for slides.
- **Output:** one PNG per infographic preset.

### Diagrams

- **Spec (zod):**
  - `title`
  - `sourceImageId` (null for an invented flow)
  - `nodes` (at most 12): `{ id, label (≤ 6 words), kind: "input" | "process" | "model" | "tool" | "store" | "output" | "actor" | "decision", group?, passageIds }`
  - `edges`: `{ from, to, label? (≤ 3 words) }`
  - `groups`: `{ id, label }`
  - `steps` (2 to 8): `{ nodeIds, edgeIds, caption (≤ 18 words), passageIds }`
- **How many diagrams:** up to **3** per video. The model decides how many the material needs: one per distinct mechanism, for example "the ReAct loop" and "how it differs from CoT".
- **Redraw:**
  - For each slide-worthy source figure that shows a structure (pipeline, architecture, loop), a vision call reads the figure image plus its caption and description, and writes the spec.
  - Every node label must appear in the figure or its caption, or trace to a passage. Captions are traced like claims.
  - The original figure is kept next to the spec for review.
- **Checking a redraw** *(my call; this guards the main anti-goal)*:
  - **Text check.** Each node label is matched against the figure's caption and description, and against the source's passages, using normalized words: case, punctuation and plurals are ignored, and every content word must appear. A label with no match is flagged on the diagram as "Not in the figure or text: <label>".
  - **Vision check.** In self-review, the model sees the redraw's final frame next to the original figure and lists missing boxes, extra boxes and wrong arrows.
  - **Fixing.** Both kinds of problem go into the fix rounds. Whatever is left shows at check-in 3.
  - **Captions** are claims, traced and kept exactly like slide claims, including **Keep anyway**. Kept status is stored in the diagram spec.
- **Invented flow:** with no suitable figure, the model builds the flow from the script's traced claims. Every node and caption links to a passage.
- **Layout:**
  - Done on the server with `elkjs` (layered algorithm), separately for each video preset.
  - Direction is DOWN, because all three video sizes are portrait.
  - Groups are compound nodes, and edges are orthogonal.
  - Node sizes come from label length at the preset's type scale.
  - The resulting coordinates are passed to Remotion as props, so the render is deterministic.
  - If the layout is too big for the frame, it's scaled down to a minimum label size. Past that, the diagram is flagged "Diagram too dense", which is a fix problem: the revision merges or drops nodes.
- **Composition:** `DiagramVideo`.
  - Each diagram is a title card (about 2 s), its steps, then a full-diagram hold (about 3 s).
  - Diagrams are joined by the style guide's transition, and the video ends on a short brand outro card (handle, small headshot, logo).
  - In each step:
    - its boxes enter (style guide entrance)
    - its arrows draw (stroke-dashoffset)
    - a pulse travels along each new arrow (when emphasis is on)
    - its caption shows in a band at the bottom
    - earlier boxes stay but dim slightly
  - Box kinds map to brand roles: process and model use primary, tool and store use accent outlines, input and output use the surface with a text border. Colors come only from the theme.
- **Timing:** about 2.5 s + 0.3 s per caption word for each step, times the speed factor.
- **Self-review:**
  - Deterministic checks: label fit, and density as above.
  - A vision check on each diagram's final frame, plus the original figure for a redraw. It asks: does the redraw match the original's structure? It lists missing or extra boxes and wrong arrows.
  - Up to 2 fix rounds, after which anything left shows at check-in 3.
- **Outputs:** an MP4 per diagram preset.
- **GIF** *(my call)*: the **first diagram only** (its title card, steps and hold), at the first ticked 4:5 or 3:4 preset. It follows phase 2's rules: 720 px, 12 fps, 15 MB with the 540 px fallback. The whole video would run 1 to 3 minutes and blow past 15 MB.
  - Diagram stills are kept as previews: the final frame of each diagram at the first preset.

### Check-in 3 UI

- **Tabs or sections:** Carousel (as today) · Infographic (one image per size) · Diagrams.
- **For each diagram:**
  - the final-frame still next to the original figure (for a redraw)
  - its steps listed with their captions
  - its source links
  - its issues
  - "Redo with a comment"
- **Players:** the MP4 at each size, plus the GIF.
- **"Download all"** includes everything, named by preset and format.

### Data

- **One migration.** `studio_projects` gains:
  - `formats` (json)
  - `pause_after_carousel`
  - `infographic` (json spec, null until derived)
  - `diagram_note` (the comment from check-in 3a)
- **A new table, `studio_diagrams`:** project, n, spec json, source_image_id, issues json.
- **`studio_outputs.kind`** gains `infographic` and `diagram-still`. The mp4/gif rows gain a `format` value through the existing `note`-style column. *(My call: a `format` column, so carousel-era and diagram outputs never mix.)*
- **Existing projects** *(my call)*:
  - They get `formats` = carousel, plus `diagram` when `animate` was on, and no pause.
  - Nothing is derived automatically. Check-in 3 offers "Make infographic and diagrams".
  - Old slide-animation MP4/GIF rows show under "Earlier slide animation" until the first diagram video replaces them. They can't be rebuilt, because `Deck` is gone.
  - Their saved slides keep their old point counts. The 3/4 rules apply only to slides the model writes or revises from now on, and the schemas accept old slides when loading.
- **Default presets** *(my call)*: the migration replaces a stored `defaultPresets` of exactly `["carousel-4x5"]` (phase 1's default, which every save wrote) with the new three. Any other stored choice is kept.

## Phases

- **Phase 3a:** platform presets, the carousel rules (3/4 points, grid, the 60% take rule, face cover), and the format and pause plumbing.
- **Phase 3b:** the infographic.
- **Phase 3c:** diagram specs, layout and video, which replace the slide animation.

All three are planned together and built in that order. Each one ships working.

## Left to the builder

- Exact typography and spacing for the infographic and the cover.
- ELK option tuning (spacing, edge routing).
- The pulse and dim styling.
- Prompt wording.
- How check-in 3 is split into tabs or sections.
