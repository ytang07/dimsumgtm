# Multiple accounts per site — design

Status: draft for approval, 2026-11-29. Extends `2026-11-27-agent-hub-design.md` and `2026-11-28-posting-design.md`.

## Intent

Yujian runs several Instagram accounts and several X accounts (fewer than 6 each for now). He wants Agent Hub to collect analytics for each and to post approved drafts to each, as it already does for his single accounts and his LinkedIn pages.

## Approach (decided 2026-11-29)

- **One Chrome profile per signed-in account.** Each profile is signed in once, and accounts never share cookies.
  - Collection keeps running all accounts at once.
  - A post can't land on the wrong account because some other tab switched users.
- **Rejected: one profile plus each site's account switcher.** Switching changes every tab on that site at once. Collection would have to run one account at a time per site, posting would have to pause it, and the switcher menus change often.

## Goals

- Add a second (third, …) Instagram or X account from the Connectors page: sign in once in that account's own Chrome window, then Check.
- Collect analytics for every included account, in parallel, each in its own profile.
- Post approved drafts to any of them. The existing identity check before the final click stays.
- Keep today's sign-ins working with no re-login.

## Non-goals

- Account switching inside one profile.
- More than about 6 accounts per site. It works, but windows and memory aren't tuned for dozens.
- Sharing the queue with other people.

## Design

### Logins

- **What a login is:** one site plus one Chrome profile directory. It's signed in to exactly one person's session.
  - On Instagram and X a login yields one account.
  - On LinkedIn a login yields the member's profile plus the pages they can post as (as today).
- **New table** `logins (id, user_id, platform, label, profile_dir, status, checked_at, created_at)`.
  - `accounts` gains `login_id`.
  - Sign-in status moves from the site to the login. A site counts as "signed in" if any of its logins is.
- **Migration:**
  - Each existing site gets login #1 pointing at today's shared profile (`<home>/chrome-profile`), with its current status.
  - Existing accounts attach to their site's login #1.
  - Nobody has to sign in again.
- **New logins** get their own directory `<home>/profiles/<platform>-<id>`.

### Browser pool

- `BrowserPool.for(profileDir)` returns the runtime for that profile, launching Chrome on first use.
- A profile's Chrome closes after 10 minutes with no open tabs, so a dozen accounts don't keep a dozen windows open.
- The existing safeguards apply to every profile:
  - sandbox on
  - clean-exit marking
  - the `__name` helper
- **Window labels:** the sign-in flow opens a first tab with a small local page that names the login, for example "Agent Hub: X login 2. Sign in in the next tab." That way it's clear which window belongs to which account.

### Connectors page

- **One card per site,** listing its logins. Each login shows its accounts, status, a Sign in button and a Check button.
- **"Add another account"** creates a login and opens its window at the site's sign-in page.
- **Remove login:** removes the login and its profile directory.
  - Its accounts and their analytics history stay but are marked "no login".
  - Scheduled posts to those accounts fail with "Sign in again". They are never moved to another account.
- **Duplicate check:** if a login turns out to be signed in to an account another login already has, Check says so and doesn't attach it twice. You'd sign out of that window, or remove the login.

### Collection and posting

- **Collection:** each account's worker uses its login's profile. Signed-out handling, sign-in checks and status updates are per login.
- **Posting:** a target's account picks the profile. The X and Instagram posters still compare the signed-in handle with the approved account before the final click. A login showing a different account aborts with nothing published.
- **Sign-in check at approval:** draft problems say "Sign in to <account> first" when that account's login is signed out.

### Data and safety notes

- Profiles hold session cookies. They live under `~/.agent-hub/profiles`, are never served by the API, and are deleted with their login.
- No passwords are stored or typed by Agent Hub. You always sign in yourself in the window.

## Testing

- **Migration:** existing accounts land on login #1 and keep their statuses.
- **Pool:** one runtime per directory, the idle close, and a relaunch after close.
- **Collection:** accounts on two logins of the same site run in two profiles in parallel, and one signed-out login doesn't stop the other.
- **Posting:** the target uses its account's profile, and a signed-out login fails only that target.
- **Duplicates:** Check on a login that finds an already-connected account refuses to attach it.
- **UI:** add a login, see it with its own status, remove it. Check at phone width.
- **Real sites:** you add a second Instagram account and Check finds it. Posting to it is covered by the test-post step, with your per-post yes.

## Calls made in this doc (check these)

- Profiles close after 10 idle minutes.
- Removing a login keeps the accounts' history but fails their scheduled posts rather than moving them.
- LinkedIn and every other site get multiple logins too, since it costs nothing extra.
- The labelled first tab is how you tell windows apart. Chrome on macOS has no reliable per-window title flag.
