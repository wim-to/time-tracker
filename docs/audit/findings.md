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
