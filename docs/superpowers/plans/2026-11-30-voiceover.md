# Voiceover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (chosen). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Diagram videos are narrated in Yujian's cloned voice: narration is written with the diagrams at the Script check-in (shaped with StoryScope), reviewed and edited there, voiced on Approve, and timed to the voice.

**Spec:** `docs/superpowers/specs/2026-11-30-voiceover-design.md`.

## Global Constraints

- ElevenLabs over HTTPS: `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/with-timestamps?output_format=mp3_44100_128`, header `xi-api-key`, body `{ text, model_id }`; response `{ audio_base64, alignment: { character_end_times_seconds } }`. The spoken length is the last end time.
- Defaults: voice `il3tHwOeoPdzf23z9Qxl`, model `eleven_v4`, voicing on. Style guide `settings.voice = { voiceId, modelId, enabled }`.
- Key `ELEVENLABS_API_KEY`: `.env.local`, then the project's `.env`.
- Narration per diagram: `{ intro, steps[], outro, edited: boolean[] (intro, steps…, outro), notes: string[] }`; step lines ≤ 40 words, intro/outro ≤ 35.
- Voice per diagram: `{ voiceId, modelId, segments: { text, file, seconds }[] }` (intro, steps…, outro); a segment is re-voiced only when its text, voice or model changes.
- Timing with voice: title = max(2 s, intro + 0.5), step = max(silent step, line + 0.4), hold = max(3 s, outro + 0.5).
- Outputs: kind `mp3` (narration per diagram, `<n>` in `diagram_n`), via one more `studio_outputs` rebuild; project `voice_chars` counter.
- Tests never call ElevenLabs (`StudioDeps.tts`).

## Tasks

1. **Data and client**: migration (mp3 kind, `voice_chars`), settings defaults and patch schema, `ELEVENLABS_API_KEY` secret with the `.env` fallback, `studio/voice/elevenlabs.ts` (`tts(text, voiceId, modelId, key) → { mp3: Buffer, seconds }`), `Diagram.narration` / `Diagram.voice` defaults.
2. **Narration at Script**: `write_diagram` writes narration; `reviewNarration` (StoryScope pass, `review_narration` tool) revises unedited lines and returns notes; the script stage plans diagrams (with narration) after the script; Approve no longer plans diagrams when they exist; script edits/comments set stale; `POST /diagrams/plan` (re-plan at check-in 2); `PUT /diagrams/:n/narration` (edit lines, marks them edited).
3. **Voicing and timing**: `voiceDiagrams(deps, project, ns?)` voices changed segments (files in `projects/<id>/voice/`), counts characters; `diagramTiming` takes segment lengths; DiagramVideo plays each segment with `<Audio>` at its frame; per-diagram narration MP3 via `renderMedia` codec `mp3`; GIF silent; voicing off or no key → silent with a progress note.
4. **Revisions keep reviewed lines**: `reviseDiagram` keeps the narration of steps whose caption and boxes didn't change and edited lines always.
5. **UI**: check-in 2 shows each diagram's steps with editable narration and StoryScope notes, a stale notice with "Re-plan diagrams and narration"; check-in 3 plays each diagram's MP3 and shows characters voiced; style guide voice settings.
6. **README; real run** (voicing only after Yujian says yes).
