# Composer notes (inspected 2026-11-28, nothing posted)

Inspected in the agent's Chrome profile, headless, by opening each composer, attaching a test image, filling a caption and discarding. The final Post/Share button was never clicked; confirmations below come from the sites' documented behaviour and are reproduced in the fixtures.

## Instagram (www.instagram.com), inspected live
- Open: sidebar `svg[aria-label="New post"]` inside a link → a small menu → text "Post" → dialog "Create new post".
- Files: button "Select from computer" opens a file chooser (`setFiles`, several at once = carousel).
- Steps: dialog "Crop" → button "Next" (a `div[role=button]`) → dialog "Edit" → "Next" → caption step.
- Caption: `div[contenteditable=true][role=textbox][aria-label="Add a caption..."]`. Counter "39/2,200".
- Read-back: the account name is shown as a `span` with the handle (e.g. "oss4.ai"); one leaf dot per item under the media (3 files → 3 dots, 6–8 px leaf divs sharing a parent).
- Final: `div[role=button]` with text "Share". Not clicked.
- Close: Escape → "Discard post?" → "Discard".
- Confirmation (documented): dialog heading changes to "Post shared" with "Your post has been shared." No link: find it on the profile grid, matching `og:title` caption.
- Noted: the web composer now has a "Schedule content" toggle. Not used (the app holds the schedule).

## LinkedIn (www.linkedin.com), inspected live
- Open: feed button "Start a post" → full-page overlay at `/sharing/compose` (not `role=dialog`).
- Author: button named with the current author ("Yujian Tang"). Clicking shows "Post as" with one row per identity: `<p>Name</p>` and an `input[type=radio]` (+label). 9 company pages listed (OSS4AI, The AI Consortium, …). The radio rows are the reliable way to pick a page and to discover pages.
- Media: button "Media" → file chooser; page-level `input[type=file][multiple]` accepting images and video only. "Next" after upload returns to the composer.
- Content types ("Expand content types"): Media, Event, Job. No document/PDF option → PDF posts dropped.
- Caption: `div[role=textbox].ProseMirror` (tiptap). A newline reads back as a paragraph break ("\n\n"), so compare with whitespace collapsed.
- Final: button "Post". Not clicked. Also a clock button (LinkedIn's own scheduler), unused.
- Close: "Dismiss" → "Discard" / "Save as draft".
- Confirmation (documented): toast "Post successful." with a "View post" link (`/feed/update/urn:li:…`).

## X (x.com): not inspected (signed out in the agent's Chrome)
- From X's long-stable test ids: composer at `/compose/post`; caption `[data-testid="tweetTextarea_0"]` (contenteditable); files `input[data-testid="fileInput"]` (multiple); previews under `[data-testid="attachments"]`; final `[data-testid="tweetButton"]`; confirmation toast `[data-testid="toast"]` "Your post was sent." with a "View" link to `/<handle>/status/<id>`.
- To confirm on the live site once signed in (Task 11).

## Limits confirmed
- Instagram caption 2,200 (counter shows it). Carousel of several images works from the web.
- LinkedIn: images and video; no PDF.
