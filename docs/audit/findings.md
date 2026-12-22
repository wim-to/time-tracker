# Findings (Time Tracker)

Known and not repeated: Sync switch tappable while signed out.

| id | area | title | sev | status | file:line |
|---|---|---|---|---|---|
| TT-1 | security (Android) | Account switch leaves the previous account's phone registration on the server; its Windows timers keep being pushed to the phone | Medium | CONFIRMED (code) | android/.../TimeTrackerApp.kt:60, PushRegistrar.kt:44, NotionSession.kt:105-113 |
| TT-2 | security (Android) | Phones signed in before #186 record the owner without a user id; another user of the same Notion workspace keeps and uploads the first user's workspaces | Medium | CONFIRMED (code) | NotionSession.kt:121-124, AccountOwner.kt:13-16, 53-75 |
| TT-3 | functional/parity | Android ignores "Description required" and required fields when stopping from the notification and with Stop and start new | Medium | CONFIRMED (code) | TimerForegroundService.kt:175, TimerViewModel.kt:910 |
| TT-4 | functional (two devices) | A start time changed on another device or in Notion is overwritten when the timer is stopped here | Medium | CONFIRMED (code) | useStore.js:1105-1131, 1246; TimerViewModel.kt:566-600, 765-790 |
| TT-5 | worker/sync | No upper bound on `updatedAt`: one device with a wrong clock blocks all later settings edits | Medium | CONFIRMED (test) | worker/src/sync.js:74-85, 101-105 |
| TT-6 | functional (DST) | Android start-time "yesterday" shifts by 24 h, an hour off on clock-change days (Windows uses calendar days) | Low | CONFIRMED (code) | TimerViewModel.kt:695 |
| TT-7 | functional (timezone) | Android reads and writes HH:MM of the running timer in the start entry's own UTC offset, not the device's zone | Low | SUSPECTED | TimerScreen.kt:1049, 1588-1597 |
| TT-8 | worker | Settings payload accepts non-object workspace entries; a Windows pull then throws on every sync | Low | CONFIRMED (test + code) | sync.js:74-85, useStore.js:1736, presets.js:8 |
| TT-9 | worker | Body is read in full before the token is checked against Notion; unauthenticated callers cost a Notion call each | Low | SUSPECTED | sync.js:118-129, push.js:114-117 |
| TT-10 | windows | Update guard compares the package name, but `app.getName()` is the product name, so the Dev build runs the updater | Low | SUSPECTED | updater.cjs:10, main.cjs:560, electron-builder.dev.cjs |
| TT-11 | android | Foreground service restarted by the system with no intent shows nothing; sign-out leaves the timer notification | Low | SUSPECTED | TimerForegroundService.kt:155 (START_STICKY), SettingsViewModel.kt:202-207 |
| TT-12 | both | `POST /pages` is retried on 429/5xx, which can create a second running entry | Low | SUSPECTED | notionClient.cjs:43-90, NotionClient.kt (retry loop) |
| TT-13 | android | Any app or web page can open `timetrackerfornotion://auth?error=x` and wipe the pending sign-in | Low | CONFIRMED (code) | NotionSession.kt:93-100, MainActivity.kt:123-134 |
| TT-14 | windows | The first request to the local sign-in listener ends the sign-in, whoever sends it | Low | CONFIRMED (code) | notionAuth.cjs:75-100 |
| TT-15 | both | Windows adopting a timer that started on the phone pushes an `active` event with empty project and fallback description back to that phone | Low | SUSPECTED | useStore.js:1329-1350, RemoteTimer.kt:78-92 |
| TT-16 | parity | Running entries with an unreadable start show on Windows but are dropped on Android | Low | CONFIRMED (code) | NotionClient.kt:286, notionClient.cjs:241 |
| TT-17 | windows | Install from before #185 that never managed to record its account (offline) adopts the previous settings for the next account | Low | SUSPECTED | accountData.cjs:81-84, main.cjs:150-158 |

Count: 0 Critical, 0 High, 5 Medium, 12 Low.

## TT-1 Account switch leaves the old account's push registration (Medium, CONFIRMED)
**What:** The phone registers its FCM token with the server under the signed-in Notion user (`PUT /devices`). When another Notion account signs in without signing out first (Choose pages / sign in again), `AccountSwitch` clears local data but nothing unregisters the token for the previous account. `SessionEvent.SignedIn` only calls `update()`, which re-registers the same token under the new account. The server now holds the token under both users.
**Reached:** sign in as A with sync on (token registered), sign in as B on the same phone. Windows timers of A are still sent to this phone (description, project id, workspace id, page id, start). `RemoteTimer.decide` ignores them because the workspace id is unknown, but the data is delivered to the device now used by B, contradicting PRIVACY.md ("signing out ... removes the phone's push address") and the intent of #186. `Expired` and `signOut` do remove it (TimeTrackerApp.kt:64, SettingsViewModel.kt:206).
**Fix:** in `NotionSession.completeSignIn`, when `accountChanged` (or the new sign-in is not the stored account), call `pushRegistrar.signedOut(previousAccessToken)` before saving the new session, or always delete the FCM token on account change so a fresh one is registered.

## TT-2 Owner without user id lets a second user of the same workspace inherit data (Medium, CONFIRMED)
**What:** `claimAccountData()` (run at every app start for phones signed in before #186) records `AccountKey.of(workspaceId, null)`: no user id, and it never asks Notion. `AccountKey.sameAccountAs` treats a null user id as "same". When user B of the same Notion workspace signs in, `AccountSwitch.onSignIn` takes the "same" branch and even upgrades the owner to B (`setOwner(signedIn)`), keeping A's workspaces, presets and active timer. The next sync pushes them under B's key `workspace:userB`. Windows does the strict thing: `recordAccountOfSettings` asks `/users/me` and `beforeSignIn` fails the sign-in if Notion cannot be asked.
**Reached:** shared Notion workspace, two people on one phone, install older than #186 that has not signed in again. Also any later sign-in where `/users/me` fails (`runCatching { userIdOf }.getOrNull()`, NotionSession.kt:109).
**Fix:** in `claimAccountData` ask Notion for the user (`userIdOf(token)`) and only record a complete key; on sign-in, when the stored owner has no user id and the new key has one, treat it as unknown and keep data only if Notion confirms (or clear). Mirror Windows: fail the sign-in when the user cannot be determined.

## TT-3 Android stops without checking required fields (Medium, CONFIRMED)
**What:** Windows #183 made every way of stopping check "Description required" and required extra fields (`checkRequiredBeforeStop`). On Android only the Stop button path (`TimerViewModel.stopTimer`, lines 846-868) checks. `TimerForegroundService.handleStop` (notification Stop, also with the app closed) and `stopActiveAndThen` (the +, presets, recent-entry play and launcher shortcuts after "Stop and start new") write the end without the check. `stopActiveAndThen` also skips `commitDescription`, so a typed but unsaved description is not written.
**Reached:** workspace with Description required, empty description, tap Stop in the notification: entry is closed with the fallback date as title. docs/usage.md says Tick Required "blocks stopping".
**Fix:** put the rule in one plain class used by the ViewModel and the service (the service can read the stored active timer and workspace), refuse and show the message; call `commitDescription` in `stopActiveAndThen`.

## TT-4 Start edited elsewhere is overwritten at Stop (Medium, CONFIRMED)
**What:** The refresh loops (`loadRunningTimers` -> `refreshActiveTimerFieldsFromNotion` on Windows, `checkActiveTimerStillRunning` + `refreshActiveTimerFieldsFromNotion` on Android) re-read only project and extra fields, never the date. The running page's start from Notion is available in the list result (`rt.startISO`) but is ignored for the active timer. Stop then writes `date.start` from the locally held `rawStart` (rounded) and `date.end`.
**Reached:** timer running on Windows and phone; change **Start time** on the phone (or in Notion); stop on Windows (or any device that has not adopted the new start). The corrected start is replaced by the old one. Windows -> phone is covered by the push (`rawStart`), phone -> Windows and Notion -> both are not. Description edited in Notion has the same stale-copy problem for the next autosave.
**Fix:** when the active page is still running and its Notion start differs from the local one, take Notion's start (update `rawStart`, ticker, notification, stored active timer) in both apps; add a test on the plain decision in both languages.

## TT-5 Unbounded `updatedAt` locks sync (Medium, CONFIRMED by test)
**What:** `PUT /settings` accepts any `updatedAt` matching `^\d{4}-\d{2}-\d{2}T[\d:.]+Z$`, including the year 2031 or 9999, and answers 409 to every later push with an earlier time. Clients then pull the stored copy (`remote.updatedAt > local`), so every later edit on every device is overwritten by the stored one and never uploaded, permanently.
**Evidence:** `docs/audit/repro-worker-updatedat.test.mjs` test 1 (future timestamp accepted, the real "now" then gets 409). Trigger: a PC or phone with a wrong date pushes once (or a malicious token holder).
**Fix:** worker rejects `updatedAt` more than a few minutes in the future (400 `invalid_payload`); clients cap their own timestamp at `max(now, server)` only when server is plausible; the only way to recover today is Delete synced settings.

## TT-6 Android "yesterday" is 24 h back (Low, CONFIRMED)
`TimerViewModel.kt:695`: `it - 24 * 3600 * 1000L`. Windows had this fixed and tested (`addDays(rawStart, -1)`, useStore.js:781). On the day clocks change, a picked start later than now lands an hour off. Fix: subtract one calendar day in the device zone.

## TT-7 Android edits start/end in the entry's own offset (Low, SUSPECTED)
`parseHHMMToISO(hhMM, referenceISO)` uses `OffsetDateTime.parse(referenceISO).withHour(..)` and `formatHHMM` shows `odt.hour` of the stored offset. If the start came from Notion with another offset (page made elsewhere, user travelled, `time_zone` set in Notion) the field shows another clock than the device and an edit keeps the other offset. Not run (no device). Fix: convert to `ZoneId.systemDefault()` before showing and editing.

## TT-8 Worker accepts junk inside `workspaces` (Low, CONFIRMED)
`isValidPayload` only checks `Array.isArray(workspaces)`. Test 3 stores `[null, 1, "x"]` (200). Windows `applySyncPayload` maps `withPresetTitles` over it and throws on `null` (and on `presets: [null]`), so each 60 s sync fails with an error until a newer valid payload exists. Android ignores non-objects. Fix: require every workspace to be an object with string `id`, presets objects.

## TT-9 Body read before authentication (Low, SUSPECTED)
`handleSettings` reads and measures the whole PUT body before `identify`; `/devices` and `/timer` call `readJson` first too. A caller with a garbage token makes the worker buffer up to the platform limit and costs one Notion `/users/me` call per request; no per-IP limit. Fix: check `Content-Length` first and identify before reading.

## TT-10 Dev build runs the updater (Low, SUSPECTED)
`updatesEnabled` rejects names ending in `-dev`, tests use `time-tracker-dev`. `electron-builder.dev.cjs` sets `extraMetadata.name = time-tracker-dev` but also `productName = "Time Tracker Dev"`; Electron's `app.getName()` prefers `productName`, and `dataFolder.cjs` relies on exactly that ("Time Tracker Dev"). So `app.getName()` is probably "Time Tracker Dev" and the guard is false. Harmless today only because the Dev build has `publish: null` (no `app-update.yml`), so checks just log errors. Not run (no Electron). Fix: also test for `/ dev$/i` or pass an explicit `isDev` flag from the build config.

## TT-11 Notification after process death and after sign-out (Low, SUSPECTED)
`onStartCommand` returns `START_STICKY` but a system restart delivers a null intent, which no branch handles, so the timer notification does not come back until the app is opened (`loadInitialState` restarts it). Signing out keeps the stored timer and the notification; its Stop then fails with "not signed in" (`stopFailed`).

## TT-12 Retried POST /pages can duplicate (Low, SUSPECTED)
Both clients retry 429/5xx for every call. For `POST /pages` a 502/504 after Notion created the page creates a second running entry on retry. Self-heals visibly (two running entries listed), no data loss. Fix: do not retry creates on 5xx, or look for a just-created page first.

## TT-13 Deep link can cancel a pending sign-in (Low, CONFIRMED)
`completeSignIn` runs `savePendingVerifier(null)` before looking at `error`/`code`. Any app (or web page) can fire `timetrackerfornotion://auth?error=x` while the browser is open; the real callback then finds no verifier and is ignored. DoS only (PKCE prevents code theft). Fix: clear the verifier only after a valid exchange or on `access_denied` with a matching `state`.

## TT-14 Local listener ends on first request (Low, CONFIRMED)
`listenForCallback` resolves on the first `GET /callback` (also `?error=...` or no code). A web page that probes localhost ports during the 10 minute window ends the sign-in (it then fails at `/token`, PKCE intact). Fix: ignore requests without a `state` that this app expects, keep listening.

## TT-15 Echo push after adopting a phone's timer (Low, SUSPECTED)
Windows `loadRunningTimer` saves `activeTimer` with `projectId: null` and the Notion title; `timerChange` turns that into an `active` event; on the phone `decide` returns `Show` for the same page and replaces description and project id with those (project name kept). Next refresh re-reads project from Notion; an unsaved draft on the phone can be replaced. Not run.

## TT-16 Unreadable start: parity (Low, CONFIRMED)
Android drops running entries whose `start` is not an `OffsetDateTime` (date-only or zone-less start, NotionClient.kt:286): invisible and unstoppable in the app. Windows lists them (`new Date(...)`) and stops them. Behaviour should be the same in both.

## TT-17 Offline sign-out before the account is recorded (Low, SUSPECTED)
Windows records the account of existing settings at start (`recordAccountOfSettings`) and at sign-out, both best effort. An install from before #185 that was offline each time never records it; the next sign-in then returns `'adopted'` and keeps the previous user's workspaces. Narrow.

## Verified sound
- Worker auth: `state` is HMAC-SHA256 signed with expiry (15 min), compared by `crypto.subtle.verify`; PKCE check on `/token`; `/callback` redirect target is fixed (loopback with validated port 1024-65535, or fixed app schemes); the HTML page escapes every reflected value and has a strict CSP; no open redirect; `redirect_uri` derived from request origin (custom domains only, `workers_dev = false`).
- Worker data isolation: every `/settings`, `/devices`, `/timer` request is filed under the key from Notion's answer for that token (`workspace_id:user_id`), never from client input; no id parameter exists, so there is no IDOR; DO is reachable only through the binding; tokens are not stored or logged; error bodies carry only fixed codes. `DELETE /settings` also clears devices, as documented.
- Push: only fields are copied into the FCM message, strings capped at 500; unknown/`UNREGISTERED` tokens are pruned; max 10 devices per user; `ttl` 600 s.
- Electron: `contextIsolation`, `sandbox`, no node integration; navigation, `window.open`, `webview` and permissions blocked; every IPC through `handle()`/`on()` with sender URL check; ids validated; protected settings fields (sign-in, account data) refused including dotted keys; `app://bundle` resolver checked with `path.win32` against `..`, `%5C`, drive letters and UNC forms (stays inside `dist`); CSP in production build; fuses set; dev-only environment variables ignored when packaged; `shell:openExternal` limited to http(s); no `innerHTML`/`dangerouslySetInnerHTML`/`eval` in `src`.
- Windows sign-in storage: DPAPI via safeStorage, token never sent to the renderer; request/generation tracking prevents a retry under another account.
- Android: only `MainActivity` exported; immutable PendingIntents; no WebView/FileProvider; backup is an allow-list of the settings DataStore only (tokens, push token, pending verifier are outside); `AccountSwitch` clears data, shortcuts, notification and caches for a known different user.
- Dependencies: Windows production audit 0 vulnerabilities; worker has none.
- Strings: all locale key sets identical (Windows 6 x 183, Android 5 locales); hard-coded text only `#RRGGBB` and quote marks.
- Timer maths: elapsed time uses wall-clock difference, so sleep/hibernate and zone changes do not drift; offsets are written with the date's own offset (DST correct on both sides); Windows start-yesterday uses calendar days.

## Could not check
Android build, lint and unit tests (not run); Electron runtime behaviour (`app.getName()`, DevTools shortcuts, installer); Cloudflare dashboard settings (secrets, rate limiting rules, observability/logs); restrictions on the Firebase Web API key in `google-services.json`; real Notion `/users/me` and date responses (offsets, `time_zone`); push delivery ordering on devices; visual layout (no device or window was rendered).


# Second round (2026-12-21)

Focus: settings sync, damaged data, and one account's or device's data reaching another. All CONFIRMED by a failing test or by tracing the code, all FIXED unless noted.

| Id | Title | Area | Severity | Status |
| --- | --- | --- | --- | --- |
| R2-1 | Settings changed on two devices: the later push replaced everything, the other device's workspaces and presets were lost | sync, both apps and worker | High | FIXED |
| R2-2 | Saving a running entry wrote every field and put old values over changes made in Notion or on the other device | both | High | FIXED |
| R2-3 | A setting changed while another account was signing in could be stored and synced as the new account's | Windows | High | FIXED |
| R2-4 | Late answers for the previous account could show or be stored after a switch or sign-out | Android | High | FIXED |
| R2-5 | A damaged settings file kept the app from starting | Windows | High | FIXED |
| R2-6 | Notion limiting requests, or a server problem, during token renewal signed the user out | worker | Medium | FIXED |
| R2-7 | A device with a slow clock dated its changes before what they were made on, so they were lost | both | Medium | FIXED |
| R2-8 | Quick successive saves could reach Notion in the wrong order | both | Medium | FIXED |
| R2-9 | Requests without a time limit could hang the app or hold up later ones | both | Medium | FIXED |
| R2-10 | Titles and texts over 2000 characters were refused by Notion | both | Medium | FIXED |
| R2-11 | A temporary link to a file kept in Notion was copied into new entries and presets | both | Medium | FIXED |
| R2-12 | The phone kept showing, and could stop again, a timer already stopped or switched on Windows, overwriting its end time | Android | High | FIXED |
| R2-13 | An edit waiting behind another save was dropped when switching timers | both | Medium | FIXED (review) |
| R2-14 | "Stop and start new" dropped unsaved edits | Android | Medium | FIXED (review) |
| R2-15 | "Stop and start new" could stop the old timer and not start the new one | Windows | Medium | FIXED (review) |
| R2-16 | A field Notion refuses blocked every way of stopping | both | Medium | FIXED (review) |
| R2-17 | An expired sign-in left a timer notification whose Stop could not work | Android | Low | FIXED (review) |
| R2-18 | Without a connection both apps showed technical English text in every language | visual | Medium | FIXED |
| R2-19 | A description or required field Notion refuses (renamed there) kept a timer from ever being stopped, and took valid edits in the same save with it | functional | High | FIXED |
| R2-20 | Edits typed just before switching to another running timer were dropped | functional | Medium | FIXED |
| R2-21 | Android: a finished save for one timer could drop an unsaved edit of another | functional | Medium | FIXED |
| R2-22 | Android: a timer switched to on Windows showed empty fields and refused Stop | functional | Medium | FIXED |
| R2-23 | Android: a late "page deleted" answer for one timer could clear another running one | functional | Low | FIXED |
| R2-24 | Android: Stop in the notification ignored edits that weren't saved yet | functional | Low | FIXED |

Earlier findings: TT-6, TT-7, TT-9, TT-10, TT-11, TT-12 and TT-14 are now FIXED. TT-13 is WON'T FIX: it can only cancel a sign-in that is then started again, and the code exchange stays protected by PKCE. TT-15, TT-16 (a running entry with only a date can't be timed) and TT-17 stay OPEN, Low.

Checks: gitleaks over the full history found only the two Firebase client keys in `google-services.json`, which are public by design. OSV-Scanner could not reach its database from the audit machine; `npm audit` was used instead: in the shipped Windows app one moderate advisory (`semver`, through `electron-updater`, slow on hostile version text, which only this repository's own releases supply), the others are in the tools that build the installer.

Screens: the Windows UI was rendered at its real size with test data, signed out, empty, loading, offline, running, dialogs, in light and dark, with long German and French texts. No overflow, no controls without a name, no console errors. The Android screens were reviewed in code only.


# Third round (2026-12-22)

Focus: settings sync, account separation, lost or damaged data, and the fixes of the second round (v1.13.0). Read again from scratch before comparing with the lists above. The Windows and worker findings were shown by a test that fails on v1.13.0, except R3-6 and R3-9, which were found by reading, like the Android-only R3-11.

| Id | Title | Area | Severity | Status |
| --- | --- | --- | --- | --- |
| R3-1 | Settings that only passed through the phone looked changed to Windows (values written as text), so the phone's old value could win from a real change on the PC. From round two's merge | Windows | High | FIXED |
| R3-2 | A device with a wrong clock never synced: every push was refused | worker, both | Medium | FIXED |
| R3-3 | Switching accounts wrote the settings file field by field; ended halfway, the previous account's workspaces were gone or under the new account | Windows | High | FIXED |
| R3-4 | A change was saved before its date; ended in between, it counted as synced and the server's older copy replaced it | Windows | Medium | FIXED |
| R3-5 | Saving a workspace dialog put back the presets from when it opened, over ones synced from the phone since; a workspace or preset deleted elsewhere meanwhile dropped the edit | Windows (presets: both) | High | FIXED |
| R3-6 | A workspace form open during an account switch could save the previous account's workspace into the new one | both | Medium | FIXED |
| R3-7 | "Delete synced settings" during a sync: the push on its way put the copy back | Windows | Medium | FIXED |
| R3-8 | After updating from 1.12 there was no common copy, so the first merge brought back deleted workspaces and presets. From round two's merge | both | Medium | FIXED |
| R3-9 | An account change or an expired sign-in during the start of the app was missed | Windows | Medium | FIXED |
| R3-10 | A sync answer that wasn't the server's read as "nothing stored" | Windows | Low | FIXED |
| R3-11 | Editing while the stored workspaces can't be read sent the new list over the server's instead of merging | Android | Medium | FIXED |
| R3-12 | Stopping a timer from the running list put an old start time over one changed in Notion within the last minute | Windows | Medium | FIXED |

Still open: TT-15, TT-16 and TT-17 (Low). By design: versions up to 1.12 don't say what a push is based on, so one can still overwrite a change made at the same moment on another device; and after "Delete synced settings" another device that still syncs uploads its copy again.

Not checked: two real devices syncing, a real Notion account, push delivery on a phone, and the installed Windows app.


# Fourth round (2026-12-22)

Focus: the same as the third, on the merged code including its fixes. Three reviewers who had not seen the earlier findings read sync, accounts and the timer. Windows settings sync was also run with three simulated devices and the worker's own code, with random changes, wrong clocks and lost answers (300 series, no difference left at the end).

| Id | Title | Area | Severity | Status |
| --- | --- | --- | --- | --- |
| R4-1 | When the answer to an upload got lost, something deleted afterwards came back or a newer change was undone | both | High | FIXED |
| R4-2 | Theme, language and formats of one account were synced into the other after an account switch | Windows (rare on Android) | High | FIXED |
| R4-3 | After "Delete synced settings", an old copy from a device that had been away replaced everything on the others | both | Medium | FIXED |
| R4-4 | A workspace renamed on one device and recoloured on another lost one of the two | both | Medium | FIXED |
| R4-5 | A new order of workspaces or presets was undone by an item added elsewhere | both | Low | FIXED |
| R4-6 | A preset, a recent entry or "Stop and start new" still under way at an account switch could start in the new account | Windows | High | FIXED |
| R4-7 | Signing in as a colleague in the same Notion workspace, on a phone that never learned who was signed in, could give them the first person's settings | Android | High | FIXED |
| R4-8 | A Retry message from the previous account could act on its entry after a switch | Windows | Medium | FIXED |
| R4-9 | A switch during the start of the app could bring back the previous account's timer | both | Medium | FIXED |
| R4-10 | Some late answers were still accepted after a switch | Windows | Medium | FIXED |
| R4-11 | Signing in to another account deleted changes that were not synced yet | Android | Medium | FIXED |
| R4-12 | A new start time followed at once by Stop: the start's write could remove the end time | both | High | FIXED |
| R4-13 | A new start time that couldn't be saved was lost at Stop | both | High | FIXED |
| R4-14 | Stop replaced the end time of an entry already stopped on another device | both | High | FIXED |
| R4-15 | "Stop and start new" with another timer running showed that one, and the new timer got its fields or didn't start | both | High | FIXED |
| R4-16 | Text typed just before leaving the timer screen was lost | Windows | Medium | FIXED |
| R4-17 | Text typed while a timer was starting was lost | both | Medium | FIXED |
| R4-18 | A start time changed around midnight went to the wrong day | both | Low | FIXED |

Shared rules have the same tests in both apps. The order of actions on the Android timer screen (R4-9, R4-12, R4-15, R4-17) was checked by reading; those paths have no automatic test there.

Still open: TT-15, TT-16 and TT-17 (Low). By design: versions up to 1.12 can still overwrite a change made at the same moment on another device; after "Delete synced settings" another device that still syncs uploads its copy again; when the same field was changed on two devices, the one with the later clock wins, also when that clock is wrong.

Not checked: two real devices syncing, a real Notion account, push delivery on a phone, and the installed Windows app.

# Fifth round (2026-12-22)

Focus: the same again, by three new reviewers, now also looking for what these problems have in common.

| Id | Title | Area | Severity | Status |
| --- | --- | --- | --- | --- |
| R5-1 | After a first Stop that failed, the End time shown in the field was ignored and the entry ended now | Windows | High | FIXED |
| R5-2 | Stopping one entry and clicking another in the list, or a start edit just before, could act on the wrong entry | both | Medium | FIXED |
| R5-3 | The notification's Stop did not wait for a start edit from the screen, which could take the end time away | Android | Medium | FIXED |
| R5-4 | When the entry couldn't be read for a moment, a stop or start edit could replace an end time set elsewhere | both | Medium | FIXED |
| R5-5 | Text typed just before the entry was stopped from the notification or elsewhere was dropped | Android | Medium | FIXED |
| R5-6 | An old description was saved over one changed on the PC, because the field had been tapped | Android | Medium | FIXED |
| R5-7 | Extra fields or the project of the previous entry ended up in the next one (stopped elsewhere, deleted, a preset of another workspace, a "play" that failed) | both | Medium | FIXED |
| R5-8 | A start time that couldn't be saved was lost after opening another running timer | both | Medium | FIXED |
| R5-9 | A "stop failed" notification stayed after the entry was stopped some other way | Android | Medium | FIXED |
| R5-10 | After "Delete synced settings", a new device on which only a theme or language was picked emptied the workspaces on the others | both | Medium | FIXED |
| R5-11 | A preset or "play" could start in another workspace picked while its fields were loading | both | Low | FIXED |
| R5-12 | An entry with a date but no time got the wrong start, or counted as stopped elsewhere | both | Low | FIXED |
| R5-13 | Creating an entry could be sent twice by the HTTP library on a bad connection | Android | Low | FIXED |
| R5-14 | Closing the message about a deleted entry, or clearing a stored timer, could clear another running timer | both | Low | FIXED |
| R5-15 | A crash between storing the new sign-in and switching the settings left one account with the other's settings | both | Low | FIXED |
| R5-16 | An account set aside by version 1.12 got the theme and language of the other account, and synced them | Windows | Low | FIXED |

**What they have in common.** Most timer findings of the last three rounds have one cause: an action looked up "the timer on screen" again after waiting for Notion, and there were several ways to stop or clear a timer next to each other, each with its own order and checks. Fixing one left the others. Now each app has one place that writes an entry's start and end. It takes the entry at the click, does one write at a time, and writes nothing when it can't read the entry first (`docs/architecture.md`, "Stop").

Still open: TT-15, TT-16 and TT-17 (Low), and two choices left as they are. **Retry** after a failed stop ends the entry when Retry is clicked, unless an end time was filled in. After "Delete synced settings", a device that was away for a while and still syncs can put its older copy on the server; the others merge it, so something they had deleted can come back.

The order of actions on Windows is tested against a small Notion that answers late (`src/store/entryWrites.test.js`), the entry writer on Android in `EntryWriterTest`. What the Android timer screen shows around it was checked by reading.

# Sixth round (2026-12-22)

Focus: the same again, by three new reviewers. One serious finding.

| Id | Title | Area | Severity | Status |
| --- | --- | --- | --- | --- |
| R6-1 | A workspace's extra fields failed to load once (opened offline): entries started without them and Stop skipped the required check | both | High | FIXED |
| R6-2 | "Next day" for an end time emptied the End time field before the stop had worked | Windows | Medium | FIXED |
| R6-3 | Extra values, or the project, of the timer on screen showed on another timer in the same workspace until Notion answered, and could be saved there | Windows | Medium | FIXED |
| R6-4 | A description typed just before turning the phone or opening Settings was lost | Android | Medium | FIXED |
| R6-5 | A refresh that was already on its way put back a description or field that was just changed | Windows | Medium | FIXED |
| R6-6 | A change made here, dated the same as or before the server's copy after an upload whose answer got lost, was never sent | both | Medium | FIXED |
| R6-7 | Closing a screen while the Notion sign-in was being renewed lost the new sign-in | Android | Medium | FIXED |
| R6-8 | Saving the workspace form undid what a sync had brought in while it was open | both | Low | FIXED |
| R6-9 | A timer picked from the list while another was starting took its place | both | Low | FIXED |
| R6-10 | A sign-in that could not be written to the phone counted as done and was gone at the next start; a sign-out during a renewal could be undone | Android | Low | FIXED |
| R6-11 | A failure just after switching accounts let a page of the previous account save its settings; the timer message address of the previous account was reused | Windows | Low | FIXED |

Left open:

- **After "Delete synced settings"**, a device that was away can put its older copy on the server, and the others may take it over newer settings (Medium). Solving it needs an id for each copy on the server, which changes what the server stores.
- Windows: a description that failed to save is dropped when you leave the timer view; a description changed elsewhere shows only after a reload; changing a workspace's database while its timer runs takes the timer off the screen (the entry keeps running in Notion). Low.
- Stopping from the list of running timers does not check the required fields. Low.
- A start that failed to save is only remembered until the app closes. Low.
- An account set aside by version 1.12 with changes that were not sent yet can send default preferences. Low.
- Changing accounts at the exact moment of another action: a stop, a saved setting or a message address can still land on the previous account for a moment. Low.
- The server accepts any valid Notion token of the same user, also one of another integration that user allowed. Low.

**What keeps producing these.** Times are safe since the fifth round, because each write belongs to one entry. What is left comes from the same kind of mistake in four other places:

1. The timer form (description, extra fields, project, workspace) is one shared state instead of belonging to an entry.
2. "Not loaded" looked the same as "empty". Fields now have a failed state; other lists don't.
3. `updatedAt` is a date, the identity of the server's copy and the sign of a change here, all at once.
4. The account is looked up again during an action instead of travelling with it.

Recommended, in this order, instead of more rounds: form state per entry with its unsaved edits, an id for each copy on the server, and one account object handed to each action.
