# Content studio: diagrams in carousels — design

Builds on `2026-11-30-content-studio-formats-design.md` (built). Everything there holds unless changed here.

## Intent

Yujian liked the animated diagrams from the first real batch and wants them in carousels too, as still slides: a diagram is more eye-catching than text, even unanimated. Diagram slides give most of the space to the diagram, with smaller text that stays readable. More diagrams per source is welcome, because each one is more content to post.

## What a source produces (agreed with Yujian)

- **The main carousel**: the script's slides, with the **strongest diagram built up inside it**, placed after the slide whose point it explains *(my call: the planner picks the spot)*.
- **One diagram post per diagram** (up to **5** per source, was 3): its own short carousel —
  1. a **cover** with Yujian's face and the diagram's "why it matters" hook,
  2. the **build-up**: one slide per step, each adding that step's boxes and arrows with the step's caption,
  3. a **closing** slide with the answer, the handle and credits.
  Together they follow Yujian's story order (why it matters → one question → evidence → the answer).
- **Build-up slides (form B, chosen):** each swipe adds the next step; the current step is highlighted and earlier steps dim, as in the video.
- **Diagram slides** give the diagram at least 65% of the slide; headings start at 56 px and captions at 32 px (at 1080 wide) instead of 88/40, with a readable minimum *(my calls)*. They use the same drawing and ELK layout as the video, so slides and video match.
- **Sizes**: every carousel (main and diagram posts) at the ticked carousel sizes (4:5, 3:4), each with a PDF.
- **Videos**: **one video per diagram** at each video size *(my call)*, instead of one video of all diagrams — each post gets a matching video, and each stays Shorts-length. A GIF per diagram at the first feed size. The 9:16 versions still need the ElevenLabs voiceover before posting to Shorts.
- **The infographic** is unchanged.

## Order *(my call)*

```
approve script ─▶ deriving (infographic + diagrams planned and checked)
  ─▶ rendering (main carousel, with the strongest diagram's build-up)
  ─▶ (pause? check-in after the carousel ─▶ Continue)
  ─▶ producing (diagram posts, a video per diagram, infographic) ─▶ check-in 3
```

- Diagrams are planned right after the script is approved, so the main carousel can include its build-up. Their checks (labels, density at every size, the visual comparison with the original figure, up to 2 fix rounds) also run before the carousel renders.
- **Pause after the carousel**: Continue's comment now revises the infographic and the diagrams **not yet in the carousel** (diagram 1 is already there; it can be redone at check-in 3).
- **Redoing a diagram at check-in 3** re-makes its post, its videos, and — for the strongest diagram — the main carousel's build-up and PDFs.
- **Redoing a script slide** still marks the infographic and diagrams out of date; Update plans them again and re-makes everything that came from them, including the main carousel's build-up.

## Diagram spec additions

- `hook`: why it matters, for the post's cover (≤ 20 words, Yujian's framing, untraced).
- `answer`: what the diagram shows, for the closing slide (≤ 25 words), traced like a claim (`answerClaim`, with "Keep anyway").
- `placeAfter`: the main carousel slide the build-up follows (only the strongest diagram, which the plan lists first; null for the others).
- Older specs without these fields get defaults (the title as hook, the last caption as answer, `placeAfter` null).

## Outputs

- A diagram post's slides are a new output kind (`diagram-slide`) tied to their diagram (`diagram_n`) and position. The main carousel's build-up uses the same rows; the carousel strip, PDF and "Download all" interleave them after `placeAfter`.
- Diagram post PDFs, videos and GIFs carry `diagram_n`.
- "Download all": the main carousel's slides numbered in order (`carousel-4x5/01.png` …), and per post `diagram-2/carousel-4x5/01.png`, `diagram-2/carousel-4x5.pdf`, `diagram-2/shorts-9x16.mp4`, …

## Check-in 3 UI

- The main carousel strip shows the build-up slides in place, marked "Diagram 1".
- Each diagram post: its slide strip and PDF per size, its videos and GIF, the original figure beside a redraw, steps with captions and claims, the answer's claim, issues, and "Redo with a comment".

## Left to the builder

- Cover and closing slide styling (reuse the carousel cover/closing look).
- How the planner phrases hooks and answers; prompt wording.
- Exact text sizes within the limits above.
