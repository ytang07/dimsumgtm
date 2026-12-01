# Content studio: voiceover — design

Builds on the formats and diagram-carousels designs (built).

## Intent

Yujian wants the diagram videos narrated in his own voice (an ElevenLabs voice clone). A YouTube Short isn't finished without it. He reviews the narration before anything is voiced, the narration is written alongside the Script check-in, and it is shaped with his StoryScope skill.

## Decisions (agreed with Yujian)

- **Review first**: no line is voiced until Yujian approves the script.
- **At the Script check-in**: when the script is written, the diagrams and their narration are planned too. Check-in 2 shows the slides, then each diagram's steps with the line he'll speak. He can edit any line; Approve voices them.
- **StoryScope**: the narration is written, then checked and revised with the parts of StoryScope that apply to an explainer: continuity of the causal chain, curiosity and revelation (his story order), recontextualisation (the answer rereads earlier steps), thematic explicitness (the point lands through what the diagram shows, not a moral), reader address, and first-person perspective. Its notes show beside the narration. *(StoryScope is a fiction rubric; using it on explainer narration is an "unvalidated extension" by its own terms.)*
- **Voice**: his clone, voice ID `il3tHwOeoPdzf23z9Qxl`, set in the style guide (voice ID and model, editable). The key is `ELEVENLABS_API_KEY`, read from `.env.local`, falling back to the project's `.env`.

## Design *(my calls unless marked)*

- **Narration per diagram**: an intro (spoken over the title card: why it matters), one line per step (what the step shows; can say more than the on-screen caption, ≤ 40 words), and an outro (spoken over the full diagram: the answer). Written by the same `write_diagram` call.
- **StoryScope pass**: one `review_narration` call per diagram maps the narration (events, causal links, the open question, the reveal, reader address) and returns revised lines plus up to 4 short notes. Lines Yujian edited by hand are never rewritten.
- **Order**: script stage = script + diagrams + narration. Approve = plan the infographic, check the diagrams (labels, density, visual check), voice, render. Editing or commenting on the script at check-in 2 marks the diagrams out of date; check-in 2 shows "Re-plan diagrams and narration" (it doesn't re-plan on every edit, to save model calls).
- **Voicing**: each segment (intro, steps, outro) is voiced separately through ElevenLabs' text-to-speech with timestamps, so each one's length is known exactly. A segment is voiced again only when its text or the voice changes. The characters voiced are counted per project and shown.
- **Timing**: with narration, the title card lasts as long as the intro (at least 2 s), each step as long as its line plus 0.4 s (at least the silent length), and the hold as long as the outro (at least 3 s).
- **Outputs**: every diagram video (all sizes) carries the narration; the GIF stays silent; a narration MP3 per diagram is delivered too.
- **Fix rounds and redo**: a diagram revised after approval (by the visual check or a redo at check-in 3) keeps its reviewed lines for steps that didn't change and writes new ones only where steps changed; changed lines are voiced, and the redo shows them.
- **No key or voicing off**: videos stay silent, with a notice at check-in 3.

## Testing

All ElevenLabs calls go through an injectable function, so tests never spend credits. The real run voices only after Yujian says yes.
