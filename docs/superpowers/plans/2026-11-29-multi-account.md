# Multiple Accounts Per Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sign in to several Instagram and X accounts (and any other site), each in its own Chrome profile, and collect from and post to each of them.

**Architecture:**
- A new `logins` table: one row per site plus Chrome profile. Accounts point at their login, and sign-in status moves from the site to the login.
- A `BrowserPool` hands out one Chrome runtime per profile directory and closes a profile's Chrome after 10 idle minutes.
- Check, collection and posting take the account's login, open its profile from the pool, and record status on that login.
- The Connectors page lists logins per site and gains "Add another account" and "Remove".

**Tech Stack:** existing stack (Fastify 5, better-sqlite3, playwright-core, React 19, vitest). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-multi-account-design.md` (extends `2026-11-28-posting-design.md` and `2026-11-27-agent-hub-design.md`)

## Global Constraints

- `profile_dir` is stored **relative to the Agent Hub home**:
  - Migrated logins use `chrome-profile`, which is today's `config.profileDir`.
  - New logins use `profiles/<platform>-<id>`.
  - Resolve it with `join(config.home, profile_dir)`.
- Login status values: `signed_in`, `signed_out`, `unknown`. A site's status is `signed_in` if any of its logins is signed in, `signed_out` if any is signed out, and `unknown` otherwise.
- New login labels: `Login <n>`, where n is 1 + the highest existing number for that platform. Migrated logins are `Login 1`.
- Idle close: 10 minutes (`IDLE_MS = 10 * 60_000`) after a profile's last open tab closes.
- Window label tab text, exactly: `Agent Hub: <Site> <label lowercased>. Sign in in the next tab.`, for example "Agent Hub: X login 2. Sign in in the next tab." It is set with `page.setContent`; no server route.
- Removing a login:
  - Delete its profile directory only if no other login uses the same `profile_dir`. All migrated logins share `chrome-profile`, so removing one must not sign the other sites out.
  - Its accounts get `login_id = null`. History stays.
  - Scheduled posts to those accounts fail at posting time with "This account's login was removed. Sign in again on the Connectors page." They are never moved to another account.
- Duplicate account: an account already attached to another existing login is never re-attached. If every account a check finds is taken, respond 409 with `<Site> <label> is signed in to <handle>, which <other label> already has. Sign out in that window, or remove this login.`
- Approval problem when the account's login is missing or not signed in: `Sign in to <handle> on <Site> first.`
- Profiles are never served by the API. Agent Hub never types passwords.
- Commit as Yujian Tang <ytang07@gmail.com>, with the session's Co-Authored-By trailer.

## Review Focus

1. **Removing a migrated login:** login 1 on X and login 1 on Instagram share `chrome-profile`. Removing one must keep the directory and must not close the other site's Chrome mid-run. Test: Task 3 "remove keeps a shared profile".
2. **Same profile opened twice:** Chrome refuses two launches on one directory. Two accounts on one login (LinkedIn personal plus a page), or a check during a collection, must share one runtime. Test: Task 2 "same dir, one runtime" (it normalises trailing slashes).
3. **A login re-signed into a different person:** after you sign a window into another account, the poster's identity check is what stops a post to the wrong account. Check attaches the new account and leaves the old one attached but unreachable. Test: Task 5 "identity mismatch fails, nothing posted" stays green on per-login profiles.
4. **Account with no login (removed):** collection skips it, approval flags it, and posting fails with the removed-login message. Tests in Tasks 4 and 5.
5. **Migration on the real database:** an account on a site with no `connector_settings` row still gets a login, and statuses carry over. Test: Task 1 "migrates existing data".

---

### Task 1: Logins table, migration and state

**Files:**
- Modify: `server/db/schema.ts` (append migration 3)
- Create: `server/connectors/logins.ts`
- Modify: `server/connectors/state.ts` (`connectorState` derives status from logins; `AccountRow.loginId`)
- Test: `tests/connectors/logins.test.ts`, `tests/db/schema.test.ts`

**Interfaces:**
- Produces:
  - `interface Login { id: number; platform: string; label: string; profileDir: string /* relative */; status: "signed_in" | "signed_out" | "unknown"; checkedAt: number | null }`
  - `listLogins(db, platform?): Login[]` (ordered by id)
  - `getLogin(db, id): Login | undefined`
  - `createLogin(db, platform): Login`: inserts with a temporary dir, then sets `profiles/<platform>-<id>`.
  - `setLoginStatus(db, id, status): Login` (sets `checked_at = now`)
  - `removeLogin(db, id): { profileDir: string; shared: boolean } | undefined`: nulls `accounts.login_id` and deletes the row. `shared` is true if another login still uses the dir.
  - `attachAccounts(db, login: Login, found: DiscoveredAccount[]): { attached: number[]; taken: { handle: string; otherLabel: string }[] }`
  - `accountLogin(db, accountId): Login | undefined`
  - `siteStatus(db, platform): { status; checkedAt }`
  - `AccountRow` gains `loginId: number | null`.

- [ ] **Step 1: Write failing tests**
  - `tests/db/schema.test.ts` "migrates existing data":
    - Create a db file with `better-sqlite3`, exec `MIGRATIONS[0]` and `MIGRATIONS[1]`, and set `user_version = 2`.
    - Insert `connector_settings` ('x', 'browser', 1, 'signed_in', 111) and ('instagram', …, 'signed_out', 222).
    - Insert accounts on x, instagram and tiktok (tiktok has no settings row). Close the db.
    - `openDb(path)`, then expect:
      - three logins, each with label `Login 1` and profileDir `chrome-profile`
      - x is `signed_in` with checkedAt 111, instagram is `signed_out`, tiktok is `unknown`
      - every account's `login_id` is its platform's login
  - `tests/connectors/logins.test.ts`:
    - "createLogin numbers from the highest": two creates on x give `Login 1` / `profiles/x-1` and `Login 2`. Remove `Login 1`; the next create is `Login 3`.
    - "attachAccounts refuses an account another login has":
      - Login A attaches `@a`.
      - Login B finding `[@a, @b]` gives attached = [@b's id] and taken = [{ handle "@a", otherLabel "Login 1" }]. `@a.login_id` is unchanged.
    - "attachAccounts takes back an account whose login was removed": after `removeLogin(A)`, B attaches `@a`.
    - "removeLogin reports a shared dir": two logins with `chrome-profile` (insert directly) give `shared: true`. Removing the last one gives `shared: false`.
    - "siteStatus": any signed_in gives signed_in; else any signed_out gives signed_out; else unknown. checkedAt is the max.
    - "new accounts from a page list keep collect false": a LinkedIn page found with `collect: false` is inserted with `included = 0`, as `upsertAccounts` does today.

- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run tests/db/schema.test.ts tests/connectors/logins.test.ts`
  Expected: FAIL (`logins` table / module missing).

- [ ] **Step 3: Implement**
  - Migration 3 SQL:
    - `create table logins (id integer primary key, user_id text not null default 'local', platform text not null, label text not null, profile_dir text not null, status text not null default 'unknown' check (status in ('signed_in','signed_out','unknown')), checked_at integer, created_at integer not null default (unixepoch() * 1000))`
    - `alter table accounts add column login_id integer references logins(id) on delete set null`
    - Insert one `Login 1` / `chrome-profile` row per platform in `(select connector_id from connector_settings union select platform from accounts)`, with status and checked_at from `connector_settings` when present.
    - `update accounts set login_id = (select id from logins where logins.platform = accounts.platform)`
  - `attachAccounts`:
    - An existing account is taken if `login_id` is not null, differs from this login, and that login exists.
    - Otherwise insert or update the account (handle, kind, `login_id = login.id`), keeping `included` for existing rows, and use `collect === false ? 0 : 1` on insert.
  - `connectorState` returns `status` and `checkedAt` from `siteStatus`. `saveConnectorState` keeps writing mode and enabled. The `status` column in `connector_settings` is no longer read.
  - Remove `upsertAccounts` once Task 3 stops using it (leave it for now).

- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run tests/db tests/connectors`
  Expected: PASS.
  - `tests/jobs/collect.test.ts` and `tests/publish/drafts.test.ts` insert into `connector_settings` with status 'signed_in' and will now see `unknown`.
  - Ruling for the executor: update those test helpers to also insert a signed-in login and set the account's login_id (add `addLogin(db, platform, status = "signed_in")` to `tests/helpers/db.ts`, and make `addAccount` attach to the platform's first login if one exists). Then run `npx vitest run` and expect all PASS.

- [ ] **Step 5: Commit** `Add logins: one Chrome profile per signed-in account`

### Task 2: Browser pool

**Files:**
- Create: `server/runtime/pool.ts`
- Modify: `server/index.ts` (build the pool; pass `browsers.for(config.profileDir)` where a single runtime is still expected)
- Test: `tests/runtime/pool.test.ts`

**Interfaces:**
- Consumes: `createChromeRuntime(profileDir)` and `BrowserRuntime` from `server/runtime/browser.ts`.
- Produces:
  - `interface BrowserPool { for(profileDir: string): BrowserRuntime; release(profileDir: string): Promise<void>; closeAll(): Promise<void> }`
  - `createBrowserPool(opts?: { idleMs?: number; make?: (dir: string) => BrowserRuntime }): BrowserPool`, with defaults `IDLE_MS` and `createChromeRuntime`.
  - `export const IDLE_MS = 10 * 60_000`
  - `profilePath(home: string, login: { profileDir: string }): string`

- [ ] **Step 1: Write failing tests** (fake `make` whose pages implement `on("close", fn)` and `close()`, which fires the listeners; `vi.useFakeTimers()`)
  - "same dir, one runtime": `for("/h/p")` and `for("/h/p/")` return the same object. `for("/h/q")` gives a second `make` call.
  - "closes after the idle time with no tabs": open a page and close it. Advance `IDLE_MS - 1` and the runtime isn't closed; advance 1 more and it is closed.
  - "an open tab keeps it alive": open two pages and close one. Advance `IDLE_MS * 2`; the runtime isn't closed.
  - "a new tab cancels the idle close": close the last page, advance half, open a page, advance `IDLE_MS`; not closed.
  - "relaunch after close": after the idle close, `for(dir).newPage()` works and calls the underlying `newPage` again. The same runtime object is reused, since `createChromeRuntime` relaunches on its own.
  - "release closes and forgets": `release(dir)` calls `close()`, and the next `for(dir)` calls `make` again.

- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run tests/runtime/pool.test.ts`
  Expected: FAIL (module missing).

- [ ] **Step 3: Implement**
  - Key the map by `resolve(dir)` with any trailing separator stripped.
  - The wrapper's `newPage` counts open pages through `page.on("close")`. When the count reaches 0 it starts the idle timer (`unref()` it), and a new page clears the timer.
  - In `server/index.ts`, create `const browsers = createBrowserPool()` and `const browser = browsers.for(config.profileDir)` so the rest of the code keeps working. Shutdown calls `browsers.closeAll()`.

- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run && npx tsc --noEmit`
  Expected: PASS, no type errors.

- [ ] **Step 5: Commit** `Add a browser pool: one Chrome per profile, closed when idle`

### Task 3: Login routes (check, sign in, add, remove)

**Files:**
- Modify: `server/routes/connectors.ts`
- Modify: `server/app.ts`: `AppDeps` gains `browsers: BrowserPool`, and `connectorRoutes` receives `{ db, browsers, home: config.home, connectors }`
- Modify: `server/index.ts`
- Modify: `server/connectors/state.ts`: delete `upsertAccounts` and its test
- Test: `tests/routes/connectors.test.ts`

**Interfaces:**
- Consumes: Task 1 `logins.ts`, Task 2 `BrowserPool` and `profilePath`.
- Produces:
  - `checkLogin(deps: { db; browsers; home }, c: Connector, login: Login): Promise<{ login: Login; taken: { handle; otherLabel }[]; attached: number[] }>`
  - Routes:
    - `GET /api/connectors`: each item adds `logins: (Login & { accountIds: number[] })[]`. Each account adds `loginId` and `signedIn` (its login is `signed_in`).
    - `POST /api/connectors/:id/logins` creates a login, opens its sign-in window, and returns `present(c)`.
    - `POST /api/logins/:id/sign-in` opens the label tab, then the site's login page in a second tab.
    - `POST /api/logins/:id/check` returns `present(c)`, or 409 with the duplicate message when every found account is taken. The response includes `skipped: string[]` when some accounts were taken.
    - `DELETE /api/logins/:id` releases the pool entry and deletes the directory only if not shared, then returns `present(c)`.
    - Kept for the Dashboard: `POST /api/connectors/:id/check` checks every login of the site in turn. `POST /api/connectors/:id/sign-in` opens login 1, creating it if the site has none.

- [ ] **Step 1: Write failing tests** (a fake pool recording which dir each `for()` got; fake pages record `goto` URLs and `setContent` HTML)
  - "check uses the login's own profile": a login with `profiles/li-2` checks through `for(join(home, "profiles/li-2"))`, and its accounts get that login_id.
  - "check marks only that login signed out": two logins; the connector's `checkSignedIn` returns false for the second dir. Login 1 stays `signed_in`, login 2 becomes `signed_out`, and the site shows `signed_in`.
  - "duplicate is refused": login 1 has `me`. Login 2's check finds only `me`, giving 409 with a body error of exactly `LinkedIn-ish Login 2 is signed in to me, which Login 1 already has. Sign out in that window, or remove this login.` Login 1 still owns `me`.
  - "add opens a labelled window": `POST /api/connectors/li/logins` creates `Login 2`. The fake pool got `profiles/li-2`. The first page's `setContent` includes `Agent Hub: LinkedIn-ish login 2. Sign in in the next tab.`, and the second page opened the login URL.
  - "remove keeps a shared profile": logins on two platforms both use `chrome-profile`. Delete one; the directory still exists and the pool's `release` wasn't called.
  - "remove deletes its own profile": a login with `profiles/li-2` and a real temp directory. After delete, the directory is gone, `release` was called, and its accounts have `loginId: null`.
  - The existing tests ("check discovers accounts…", "sign-in opens the login page") are updated to the new deps and stay green.

- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run tests/routes/connectors.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement**
  - `checkLogin` is today's `checkConnector` body on `browsers.for(profilePath(home, login))`, using `attachAccounts` and `setLoginStatus`. The title in the label tab escapes the site name and label as HTML.
  - `rm(dir, { recursive: true, force: true })` runs only when `!shared` and the resolved path is inside `join(home, "profiles")`.

- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run && npx tsc --noEmit`
  Expected: PASS.

- [ ] **Step 5: Commit** `Add login routes: add, check, sign in and remove accounts per profile`

### Task 4: Collection per login

**Files:**
- Modify: `server/jobs/collect.ts`: `CollectDeps.browser` becomes `browsers: BrowserPool` plus `home: string`
- Modify: `server/app.ts`, `server/index.ts` (pass `browsers` and `home`)
- Test: `tests/jobs/collect.test.ts`

**Interfaces:**
- Consumes: `accountLogin`, `setLoginStatus`, `profilePath`, `BrowserPool`.
- Produces: none new.

- [ ] **Step 1: Write failing tests**
  - "two logins on one site run in two profiles at once": two accounts on two signed-in logins of `test`. The fake pool records two different dirs, and both workers are done. To show they run in parallel, both `newPage` calls happen before either first `goto` resolves (use a deferred promise in the fake page).
  - "a signed-out login doesn't stop the other": login 2's dir returns `signedIn: false`. Its worker is `signed_out` and login 2 becomes `signed_out`; the other worker is done and login 1 stays `signed_in`.
  - "skips accounts with no login or a signed-out login": an account with `login_id = null` and one on a `signed_out` login get no worker. If those are the only accounts, the run fails with the existing "No signed-in accounts to collect…" message.

- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run tests/jobs/collect.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement**
  - Jobs are built from included accounts whose login is `signed_in` and whose connector is enabled with the capability.
  - `collectAccount` receives the login and gets its page from `deps.browsers.for(profilePath(deps.home, login))`.
  - Both signed-out branches call `setLoginStatus(db, login.id, "signed_out")` instead of `saveConnectorState`.
  - The weekly collect in `index.ts` passes the same deps.

- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run && npx tsc --noEmit`
  Expected: PASS.

- [ ] **Step 5: Commit** `Collect each account in its own login's profile`

### Task 5: Posting and approval per login

**Files:**
- Modify: `server/publish/post.ts`: `PostDeps.browser` becomes `browsers: BrowserPool` plus `home: string`
- Modify: `server/publish/drafts.ts` (`draftProblems`)
- Modify: `server/index.ts` (`publishDeps`)
- Test: `tests/publish/post.test.ts`, `tests/publish/drafts.test.ts`, `tests/publish/scheduler.test.ts` (deps only)

**Interfaces:**
- Consumes: `accountLogin`, `setLoginStatus`, `profilePath`, `BrowserPool`.
- Produces: none new.

- [ ] **Step 1: Write failing tests**
  - post.test "posts from the account's own profile": a target on an account of login `profiles/x-2` gets its page from that dir.
  - post.test "removed login fails with nothing opened": an account with `login_id = null` gives `failed` with error `This account's login was removed. Sign in again on the Connectors page.`, and the pool was never asked for a page.
  - post.test "signed-out login fails only that target": login 2 signed out gives target 2 `failed` with `Signed out of X. Sign in on the Connectors page.` and login 2 `signed_out`. A second target on login 1 posts.
  - post.test "identity mismatch fails, nothing posted" (existing test, now on a per-login profile): stays green.
  - drafts.test "approval names the account": an X account `@two` on a signed-out login gives the problem `Sign in to @two on X first.`. An account with no login gives the same. Update the existing "Sign in to X first." expectation.

- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run tests/publish`
  Expected: FAIL.

- [ ] **Step 3: Implement**
  - `postTarget` looks up `accountLogin` before claiming the target. With no login it calls `fail` with the removed-login message.
  - The page comes from the login's profile. When signed out it calls `setLoginStatus(... "signed_out")`.
  - `draftProblems` checks the target's account login status instead of `connector_settings`.

- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run && npx tsc --noEmit`
  Expected: PASS.

- [ ] **Step 5: Commit** `Post from each account's own login and name the account when it needs signing in`

### Task 6: Connectors page, draft editor and Dashboard

**Files:**
- Modify: `web/api.ts`: `Account` adds `loginId: number | null; signedIn: boolean`; `ConnectorInfo` adds `logins: LoginInfo[]`; new `LoginInfo { id; label; status; checkedAt; accountIds: number[] }`
- Modify: `web/pages/Connectors.tsx`
- Modify: `web/pages/DraftEditor.tsx`: accounts list uses `a.signedIn`; the "Not signed in" line lists signed-out accounts by handle
- Modify: `web/pages/Dashboard.tsx`: `collectable` uses `a.signedIn`
- Modify: `web/styles.css` as needed

**Interfaces:**
- Consumes: Task 3 routes and response shapes.

- [ ] **Step 1: Build the Connectors page**
  - One panel per site. The header row keeps the site name, the site status, Mode and "Include in collections".
  - Below that, one block per login:
    - its label, status and "checked …"
    - Sign in, Check and Remove buttons. Remove asks first: `Remove <Site> <label>? Its Chrome profile is deleted and you'd sign in again to use it. Analytics history stays.`
    - its accounts table (handle, kind, Collect checkbox), as today
  - Accounts with `loginId === null` are listed under "No login" with the note "Sign in again to collect or post."
  - An "Add another account" button under the logins flashes `Sign in in the new Chrome window labelled <Site> login <n>, then press Check.`
  - A 409 from Check flashes the server's message.

- [ ] **Step 2: Update the draft editor and Dashboard** to per-account `signedIn`.

- [ ] **Step 3: Verify**
  - Run: `npx tsc --noEmit && npx vitest run`. Expected: PASS.
  - In the browser pane against the user's running dev server (Terminal tab c1, http://localhost:5173/#/connectors), check that:
    - the existing logins show as Login 1 per site with their accounts and statuses
    - the layout holds at 375 px width with no horizontal scroll
  - Don't press "Add another account" on the user's real data. Use the scratch home (`AGENT_HUB_HOME=<scratch>` on another port) for add and remove.

- [ ] **Step 4: Commit** `Show logins per site on Connectors, with add and remove`

### Task 7: Real second account (needs Yujian)

- [ ] Restart the dev server so migration 3 runs, then confirm the Connectors page still shows the existing Instagram and LinkedIn sign-ins.
- [ ] Yujian presses "Add another account" on Instagram, signs in to the second account in the labelled window, and presses Check. Expect the second handle under Login 2, with Login 1 unchanged.
- [ ] Posting to it is covered by the posting plan's Task 11 test posts, each with Yujian's yes in chat. Nothing is posted here.
