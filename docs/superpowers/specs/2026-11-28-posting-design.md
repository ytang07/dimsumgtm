# Posting — design

Status: draft for approval, 2026-11-28. Extends `2026-11-27-agent-hub-design.md`. Where the two disagree, this doc wins. (The earlier doc assumed each site's own scheduler and an approval pause at posting time. Both changed; see "Approval" and "Approaches".)

## Intent

Yujian wants to prepare media posts ahead of time, approve them once, and have Agent Hub publish them at the scheduled times on LinkedIn, X and Instagram. It's the first time Agent Hub writes to a site. A wrong post goes out publicly under Yujian's name with nobody watching, so the design is built around posting exactly what was approved, or nothing.

This is the scheduling half of phase 4. Generating the media (carousel → animation → voiceover) comes later and will feed drafts into this queue.

## Goals

- Create a draft: upload media, write a caption, pick one or more target accounts (personal LinkedIn, a LinkedIn company page, X, Instagram) and a date and time for each.
- Check each target against its site's limits when the draft is saved, not at posting time.
- Approve a draft. Approval covers exactly the media, the caption and the time per target.
- Agent Hub publishes each approved target at its time, records the live post's link, and shows the outcome.
- Published posts show up in analytics on the next collection, with no extra work.

## Non-goals (this version)

- TikTok and Rednote posting.
- Generating media; Beehiiv; ElevenLabs.
- Editing or deleting posts after they're published. First comments, location, collaborators, tagging people, polls.
- Alt text. Wanted later; each composer puts it somewhere different.
- Posting while the Mac is asleep or off.

## Anti-goals (a failure even if it works)

- Publishing anything that differs from what was approved: a changed caption, a missing or extra image, the wrong account, the wrong order.
- Publishing the same post twice.
- A model deciding any click in a scheduled post.
- Posting hours late without being asked to.
- Posting a draft that was edited after it was approved.

## Approaches

Decided with Yujian on 2026-11-28.

- **Who holds the schedule:** Agent Hub, not each site's scheduler. It's one consistent flow across all three sites, and the app can confirm each post went live. The cost is that the Mac must be awake with Agent Hub running at the scheduled time. Site schedulers were rejected because support is uneven: LinkedIn schedules on the web, X may need Premium, and Instagram needs Meta Business Suite.
- **How it posts:** a built-in browser poster per site, chosen. It's a fixed script that drives the site's own composer in the agent's Chrome, using the existing sign-ins. Rejected alternatives:
  - The agent posting under tighter rules: a model would decide clicks on public accounts with nobody watching.
  - Official APIs: heavy setup (a Meta app linked to a Facebook Page, LinkedIn developer approval for company pages, X free-tier limits). Revisit per site if a browser poster keeps breaking.

## Drafts and approval

- **What a draft holds:** media items in order, a base caption, and one or more **targets**. A target is an account, a scheduled time and, optionally, its own caption. A per-target caption is needed because X allows 280 characters where LinkedIn allows 3,000.
- **Statuses:**
  - Draft: `draft → approved → (each target) scheduled → posting → posted | failed | missed | unsure`, plus `canceled`.
- **Approval freezes the draft.** Agent Hub stores a content hash of the media bytes, the captions and the target list at approval. Before posting, it recomputes the hash and refuses if it changed. Editing an approved draft moves it back to `draft` and its targets need approving again.
- **Times and multiple pages:**
  - Times are entered and shown in the Mac's local time zone and stored as UTC.
  - A draft can target several accounts on the same site, for example the personal profile and two company pages. Each one is its own target.
- **Targets must be signed in.** A target account must be connected and included. If the site is signed out at posting time, the target fails with "signed out" and Yujian is told.
- **Media:**
  - Copied into `~/.agent-hub/media/<sha256>.<ext>` on upload, and never changed in place.
  - Accepted types: JPEG, PNG, MP4 and MOV, plus PDF for LinkedIn document posts. A PDF is the "PDF carousel" Yujian mentioned for phase 4.

### Per-site limits, checked when the draft is saved

Starting values. The first task confirms them on the live composers and adjusts them.

| | Instagram | X (no Premium) | LinkedIn |
|---|---|---|---|
| Caption | 2,200 chars, 30 hashtags | 280 weighted chars (a link counts as 23) | 3,000 chars |
| Media | 1–20 items, images and videos mixed; a single video posts as a Reel | 1–4 images, or 1 video | 1–20 images, or 1 video, or 1 PDF (needs a title) |
| Text only | not allowed | allowed | allowed |

## Scheduler

- **Tick:** every 30 seconds. A due target is any `scheduled` target with time ≤ now, on an approved draft whose hash still matches.
- **One post at a time,** through the agent's Chrome. It shares the browser with collection: a post waits for the current collection worker to finish its page, and collection waits while a post is in progress.
- **Grace period:** if Agent Hub starts up, or the Mac wakes, more than **15 minutes** after a target's time, the target becomes `missed` and waits. Yujian can choose **Post now** or **Reschedule**. It never posts late on its own.
- **Keeping the Mac awake:** while any target is due within the next 60 minutes, Agent Hub holds `caffeinate -i` (idle-sleep prevention, no admin rights needed). It can't stop sleep when the lid is closed on battery, and it can't wake a sleeping Mac. The queue page says so next to the next post.
- **No double posts:**
  - A target is set to `posting` before the poster touches the composer.
  - A failure before the final Post click returns the target to `failed` with nothing published.
  - If Agent Hub stops while a target is `posting`, it never retries it. On boot it marks the target `unsure` and asks Yujian to check the site, then mark it posted or post it again.
  - No automatic retries anywhere.

## Posters

Each connector gains a `post.write` capability with a deterministic `publish()`:

```ts
publish(ctx: { page; account; media: { path; kind }[]; caption; title?; signal }): Promise<{ url?: string }>
```

- **What a poster does:** opens the composer and attaches the files in order. It sets the caption by pasting the exact text, not by simulated typing, and then reads it back. For LinkedIn company pages it picks the account in the composer's "post as" control. It clicks the site's final Post or Share button, waits for the confirmation, and finds the new post's link.
- **Checks before the final click:**
  - Each poster reads the composer back: the caption text, the number of media items, and the account shown.
  - If anything differs from the approved draft, it aborts before the final click.
  - Screenshots are saved just before the final click and just after it.
- **Waiting for video:** posters wait for upload and processing up to a per-site timeout: 10 minutes for video, 2 minutes otherwise.
- **The agent is never used for `post.write`,** not even as a fallback. The policy layer refuses the publish capability to the agent engine.

## Results

- **Posted:** `posted` with the post's URL, which the poster tries to find:
  - X: the "View" link in the toast.
  - LinkedIn: the "View post" link.
  - Instagram: the newest item on the profile grid, matched by caption.
- **No link found:** `posted` with "link not found", plus the after-click screenshot.
- **Failed:** the step that failed, a screenshot, and nothing published.
- **Notice:** a macOS notification for posted, failed, missed and unsure, so Yujian hears about it without opening the app.

## UI

A new **Publish** page in the rail:

- **Queue:** upcoming targets in time order, grouped by day, showing:
  - the account, a media thumbnail and the first line of the caption
  - the status
  - Post now, Reschedule and Cancel buttons
- **Draft editor:**
  - media dropzone with drag to reorder
  - a caption box with a live count for each selected site, and a per-site caption override
  - account picker (signed-in accounts only)
  - a date and time for each target
  - a per-site preview of what will be posted
  - Save draft and Approve
  - Limit problems block Approve and say what to change.
- **History:** posted, failed, missed and unsure targets, with links, screenshots and errors.
- **Dashboard:** the next scheduled post is shown under "Recent runs".

## Data (SQLite, all with `user_id` default 'local')

- `media (id, sha256, path, kind, mime, bytes, width, height, duration_ms, created_at)`
- `drafts (id, caption, title, status, approved_hash, approved_at, created_at, updated_at)`
- `draft_media (draft_id, media_id, position)`
- `draft_targets (id, draft_id, account_id, scheduled_at, caption_override, status, post_url, error, screenshot_before, screenshot_after, started_at, finished_at)`

## Testing

- **Fixture composers:** a local fixture composer per site, imitating each one's upload, caption, account switch, final button and confirmation. Posters are tested against them, including:
  - the read-back mismatch abort
  - a slow upload
  - a missing confirmation
- **Unit tests:** scheduler (due, grace, missed, unsure-on-boot, one at a time, hash mismatch), limits, approval freezing.
- **Real sites:** one test post per site, each one approved by Yujian in chat before it's published, then deleted by Yujian if wanted. Nothing is posted to a real account without that per-post yes.

## Calls made in this doc (not discussed; check these)

- The 15-minute grace period before a target becomes `missed`.
- `caffeinate` for 60 minutes before a due post.
- macOS notifications for every outcome.
- LinkedIn PDF document posts are in scope.
- Captions are pasted, not typed.
- No automatic retries.
- Alt text is left out.

## Left to the builder

- Composer selectors, how each poster detects confirmation, thumbnail generation, and the UI layout within the existing design language.
- Whether to use a native notification module or `osascript` for notifications.
