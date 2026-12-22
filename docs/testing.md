# Testing

## Running the tests

Windows app (Node's built-in test runner, no extra framework):

```bash
cd windows
npm ci
npm test            # node --test, unit tests in src/ and electron/
npm run lint        # ESLint
npm run check       # lint + unit tests + build
npm run audit:all   # known vulnerabilities in every dependency (needs the internet)
```

The tests import only pure modules and the Zustand store with a stubbed `window.notionAPI`, so they run without Electron. On a fresh checkout, `npm install --ignore-scripts` is enough and skips downloading the Electron binary.

CI (`.github/workflows/ci.yml`) runs lint and `npm test` on every push to `main` and on pull requests that don't come from a Claude Code session; a Claude session runs them itself before pushing its `claude/` branch, so CI skips them there and only builds and checks the installer. The release workflow publishes only a commit whose CI run on `main` passed (it waits for that run if it is still going), so a failing test blocks the release.

**Installer smoke test (Windows, in CI).** On every pull request and before every release, `windows/scripts/smoke-test-installer.ps1` installs the installer silently on a Windows machine, checks the Start menu shortcut, starts the installed app with all Electron fuses on, waits for its window (titled *Time Tracker*), checks it doesn't crash, and uninstalls it. Pull requests use the *Dev* installer, which is attached to the run so it can be tried by hand without touching the real app.

Android, inside `android/`:

```bash
./gradlew testDebugUnitTest                      # JVM unit tests
./gradlew lintDebug                              # Android lint; errors fail the build (no baseline)
python3 -m unittest discover -s scripts/tests    # scripts (version maths, keystore secret, the emulator tests' screen reader)
```

Android emulator tests (by hand only, see below): the debug APK on a real Android emulator, run with `bash scripts/emulator-flows.sh` from `android/`.

The unit tests cover the sync payload: round trips, the shapes the Windows app writes, rejecting invalid payloads, and the JSON helpers. CI runs the script tests, unit tests and lint (not on pull requests from `claude/` branches, whose session already ran them), then builds the debug and release APKs, so compile and R8 errors fail the check too; the release workflow publishes only a commit whose CI run on `main` passed. Test and lint reports are attached to every CI run (`android-reports`).

## Android emulator tests

Unit tests run on the JVM; some bugs only show on a real phone (a gesture on a slow frame, a
screen that loses its state when the phone turns). For those, `.github/workflows/emulator.yml`
("Emulator tests") starts an Android 14 emulator (Pixel 6). It runs **only when started**:
Actions → Emulator tests → Run workflow on a branch, or a Claude Code session starts it when a
change needs a device (see `CLAUDE.md`). A run takes 10 to 15 minutes. It builds the debug APK,
installs it and runs `android/scripts/emulator-flows.sh`, which taps through the app with `adb` and
checks what is on screen with `uiautomator` (`android/scripts/emulator_ui.py`, tested in
`android/scripts/tests/`). The emulator has no Notion account, so it checks what a person who is
not signed in can do:

- **start**: the app opens on the "Connect to Notion" setup screen with its explanation and the
  "Open settings" button;
- **settings**: Open settings shows the list of pages; the Notion page shows the sign-in and
  stays open when the phone turns to landscape and back; the Sync page shows the sync switch; on
  the Workspaces page Add workspace opens the form, a typed name shows, and closing asks about
  unsaved changes before Discard returns to the page;
- **theme**: on the Appearance page the theme choice (Dark, then System) works, and the phone's
  own dark mode;
- **dutch**: choosing Nederlands on the Language page translates the app at once (Settings and
  the setup screen), and English brings it back;
- **large-text**: with the largest font size the way into Settings still works;
- no crash or freeze in the log, and the app still runs at the end.

Every step keeps a screenshot (and what uiautomator saw), and the Settings flow a video. Results:
the job summary, the `emulator-results` artifact, and the branch `emulator-results/<branch>`
(README.md with every check, `shots/`, `video/`, `logcat.txt`), which can be read on GitHub
without downloading anything. These branches are overwritten on every run; delete old ones
whenever you like.

**Not covered:** everything behind the Notion sign-in (the timer and its notification, recent
entries, presets, saving a workspace, sync), the sign-in in the browser, launcher shortcuts, and
the Windows app. A possible later step is a debug-only demo mode with made-up data, so the
emulator can see a signed-in app without a Notion account.

Add a flow under "App flows" in `android/scripts/emulator-flows.sh` for every fix a person can
see. The helpers above it (`check_tap`, `check_text`, `pref` for a DataStore value, `rotate`,
`rec_start`/`rec_stop`) work for every app; `scroll_to` is this app's own, for the lazy Settings
list.

To run them yourself, start an emulator (Android Studio → Device Manager), then from `android/`:

```sh
./gradlew assembleDebug
bash scripts/emulator-flows.sh
```

The emulator on GitHub's runners is slow and sometimes stalls. When a check fails, look at its
screenshot first: a screen that was still loading is a timing problem in the script (give
`check_text` more seconds), not a bug in the app.

## Vulnerability check (CI)

"Windows checks" looks for known vulnerabilities in the Windows app's packages in two steps:

1. `npm audit --omit=dev --audit-level=high`: the packages that ship inside the app.
2. `npm run audit:all` (`windows/scripts/audit.mjs`): every package, also Electron, React, zustand
   and the build tools, which are development dependencies and which step 1 leaves out. It fails
   on any **high or critical** advisory that is not on the list of exceptions in that script.
   Moderate findings don't fail it (today: six, all `minimatch` inside electron-builder, fixable
   only with a breaking `npm audit fix --force`).

An exception names one advisory (its `GHSA-…` id) of one package, with the reason and when it
ends. Another advisory for the same package still fails. An exception that no longer matches
anything does not fail the step: the run shows the warning "Audit exception no longer needed" with
the ids to remove from `windows/scripts/audit.mjs`. The step also fails when npm gives no usable
answer. The only exceptions today
are the advisories of `tar` 7, which electron-builder uses while building the installer (fixed in
tar 8, which electron-builder does not accept yet). When the step fails: run `npm audit fix` in
`windows/` (never `--force`) and push the changed `package-lock.json`. The rule is in
`scripts/audit-lib.mjs`, unit tested in `scripts/audit-lib.test.mjs`.

## What is covered

All tests are unit tests. Windows: 253 tests across 27 files, among them:

| File | Covers |
|---|---|
| `src/lib/rounding.test.js` | Round to nearest 5/10/15 at, below and above the midpoint; exact boundaries; minimum duration at stop |
| `src/lib/format.test.js` | Fallback title per date format; recognising generated titles in any format; leaving real descriptions alone; a day later or earlier keeps the clock time, also when the clocks change |
| `src/lib/notionValues.test.js` | Building Notion values for every writable type; empty values omitted; number parsing; reading preset values saved by the Android app, also for a whole form (the preset editor) |
| `src/lib/color.test.js` | Light/dark workspace colour variants reach ~3:1 contrast; extremes (white, black, yellow) stay usable and recognisable |
| `src/lib/presets.test.js` | Untitled presets get their description or the workspace name; workspaces without presets are untouched |
| `src/lib/descriptionAutoSave.test.js` | A running timer's description is auto-saved only when it really changed; spaces and an emptied field don't trigger a save |
| `src/lib/setupStep.test.js` | Which setup screen the timer shows: sign in when not signed in, add a workspace without one, nothing once both are set or while settings load |
| `src/lib/settingsPages.test.js` | Windows Settings: which pages the hub opens, where Back leads (page to hub, hub to timer), when Escape counts as Back (not in a field, a list or a dialog), the line each card shows; every language file has the same strings, no em dash, and the shared word for the theme that follows the device |
| `src/lib/schema.test.js` | Which configured extra fields count as missing (not in the schema, or not writable), for the warning on the timer screen (same rule as Android) |
| `src/lib/stopStart.test.js` | The start a stop writes: Notion's when it was changed there or on another device, the local one when it is the same minute or Notion can't give one (same rule as Android) |
| `src/lib/syncDecision.test.js` | Settings sync: pull, push, merge or nothing; what a merge keeps, takes and leaves deleted; dates of changes with a clock that is off; never push from an empty new install |
| `electron/settingsFile.test.cjs` | A damaged settings file is set aside and the app starts with new settings; other errors are passed on |
| `electron/settingsSync.test.cjs` | Sync server calls with the Notion token; a refused push returns the newer copy; 401 renews the token once; errors; payload check for IPC |
| `electron/timerPush.test.cjs` | Which saves of the active timer reach the phones (start, new start time or description, switching timers, stop; nothing for an unchanged save); sends with the Notion token, renews it once on 401, nothing while sync is off or signed out, in order, a network error is swallowed; a change still waiting when another account signs in goes out with its own sign-in |
| `src/lib/errors.test.js` | IPC noise is stripped; "not signed in" and "can't connect" become readable messages; a deleted page and a refused value are recognised; a cancelled sign-in is recognised |
| `src/store/useStore.test.js` | `init()` is idempotent under React StrictMode (no double interval); a failed running-timer query keeps the active timer; a failed schema fetch keeps the extra field values; starting reports whether it worked; the tray's Stop and "Stop and start new" save unsaved edits first and keep the timer when that fails; a preset picked while a timer runs opens the timer screen; the start time is written only when changed, never in the future, and keeps the extra fields; a stop writes the start Notion has now, writes nothing and offers Retry when Notion can't be read, and refuses a manual end before that start; a setting changed during a sync push is still pushed; another Notion account signing in drops the previous account's workspaces, timer, lists and sync times and reads its own, uploads nothing of the previous account, and ignores a sync, lists or a timer start that were still under way |
| `src/store/entryWrites.test.js` | Actions at the same moment against a small Notion that answers late: a start edit, Stop and a click on another timer each land on their own entry; an end time set elsewhere stays when a read fails; nothing of a stopped or deleted entry ends up in the next one; a start that couldn't be saved survives a look at another timer; Retry; a date without a time |
| `src/store/accountSwitch.test.js` | Another account signing in while a preset, a recent entry or "Stop and start new" is under way starts nothing in the new account; its own theme and language; old Retry messages are gone |
| `src/store/timerForm.test.js` | The timer form: extra fields that failed to load are loaded again and block a start or stop while unknown, nothing of one timer shows on another, a late refresh doesn't undo an edit, the workspace form keeps what a sync brought in |
| `src/store/syncDevices.test.js` | Three simulated devices change settings at random and sync with the worker's own code, also with wrong clocks and lost answers: they end up the same and no change is lost |
| `electron/notionTokens.test.cjs` | The sign-in is saved encrypted, plain fallback without encryption, signing out clears it, an undecryptable one reads as signed out, an old API key is deleted, the renderer never sees a token |
| `electron/notionAuth.test.cjs` | Sign-in opens the server with a local port and swaps the code with the matching verifier; Cancel on Notion's page, cancel from the app, a refused code and the listener timeout; one refresh for several failing requests; a refused refresh signs out, a server problem keeps the sign-in; signing out (or in again) while a refresh is under way is not undone by its answer; a request started under one sign-in never gets the token of the next one; a sign-in is only saved after the account check, and not when that fails |
| `electron/accountData.test.cjs` | The account is the Notion workspace and user; the same account signing in again keeps everything; another account starts without the first one's workspaces, running timer and sync times; theme, language and formats go along with the account they were synced for; going back brings the first account's settings back; the UI can't read or write these fields |
| `electron/notionClient.test.cjs` | A 401 renews the token once and retries; no renewal means "not signed in"; no loop on a second 401; nothing is sent without a sign-in; a request without an answer ends after its time limit with a clear message; which account a sign-in belongs to |
| `electron/ipcValidation.test.cjs` | What the UI may send to the main process: Notion ids (32 hex characters, nothing else), the start/stop requests and status queries, switches and theme by type; the sign-in fields can't be written, not even with a dotted key; an empty timer state doesn't throw |
| `electron/trayMenu.test.cjs` | A preset name keeps its "&" in the tray menu |
| `electron/bundlePath.test.cjs` | `app://bundle/` maps only to files inside `dist/`; `../` and encoded tricks, other schemes and hosts are refused |

Android: tests in `SyncDecisionTest` (same sync rule as Windows, reading the server's answers), `SyncMergeTest` (same merge rule as Windows), `SettingsSyncerTest` (whole syncs against a fake server: edits on two devices, a refused push, a push whose answer got lost, a change during a sync, an account switch), `NotionValuesTest`, `TimerDetailsTest` (only changed fields are sent), `ClockTimesTest` (times across a clock change and another zone), `NotionErrorsTest`, `NotionSessionTest` (the same sign-in and refresh rules as Windows, the challenge, the Dev build's own app link, reading the server's answers), `SyncPayloadJsonTest`, `DescriptionAutoSaveTest` (same auto-save rule as Windows; an unsaved draft survives the screen being drawn again), `SetupStepTest` (same setup-screen rule as Windows), `SettingsPageTest` (every settings page has its own route and is found again by its name; an unknown name gives the list), `TilePositionTest` (which corners of a tile in a group are rounded), `RemoteTimerTest` (which timer from Windows the phone shows, follows or clears; its own timer is never replaced), `PushRegistrarTest` (registered while signed in with sync on, removed when sync is off or on sign-out, the address dropped when the sign-in expired), `AccountSwitchTest` (the same Notion account keeps the data on the phone, another workspace or another user sets it aside, an unknown user keeps it), `OtherAccountsTest` (an account gets its own settings back, and only its own), `NotionOwnerTest` (reading the signed-in user from Notion's answer), `StopRequirementsTest` (a field that was never read is not an empty one; a required description or extra field that is empty blocks stopping, from the screen and from the timer stored for the notification, same rule as Windows), `StopStartTest` (the start a stop writes and when an entry was already stopped, same rule as Windows), `EntryWriterTest` (stops and start edits in turn and on their own entry, nothing written when the entry can't be read or was stopped elsewhere, a start that wasn't saved yet, finishing when the screen is gone; creating an entry is not sent twice) and `NotionDateStartTest` (reading an entry's times and status from Notion's answer); `NotionSessionTest` also checks that the data is switched before the new sign-in is stored, `RunningClockTest` (editing the start of a running timer moves its running time on screen and in the notification, and a start later than now counts as in the future, as on Windows), `ShortcutIconColorTest` (launcher shortcut colour: no colour keeps the app icon, light colours are darkened just enough for the white hand, hue kept), `BackupRulesTest`, plus the release-script tests in `android/scripts/tests/` (version parsing and bumping, version codes, keystore-secret decoding).

Worker (`worker/`): `src/index.test.js`, `src/sync.test.js` and `src/push.test.js` run with `node --test` in the "Worker" CI job: start refuses bad parameters, callback goes only to the app that started (local port on Windows, the matching app link on Android) and refuses forged or expired states, the code is only swapped with the right verifier, refresh passes `invalid_grant` on, pages follow the browser language; settings are kept per Notion workspace and user, an older push is refused with the stored copy, delete works, expired tokens get 401 and API keys 403, bad and oversized payloads are refused, Notion is asked once per token. Timer notifications (`push.test.js`): a timer reaches only the phones of that Notion user, at high priority for both a start and a stop; phones are kept once, at most 10, removed on unregister, when Firebase reports them gone, and with the synced settings; the Google access token is reused; without the Firebase key nothing is sent; bad input and missing sign-ins are refused; the JWT is checked against the key.

## Screenshot run (Windows)

The unit tests don't show how the Windows app looks. For that, `.github/workflows/screenshots.yml`
("Screenshots") starts the real app on a Windows machine, walks through it and saves a picture of
every step. It runs **only when started**: Actions → Screenshots → Run workflow on a branch, or a
Claude Code session starts it when a UI change needs to be seen (see `CLAUDE.md`). It does not run
on pull requests and is not a required check. A run takes a few minutes. It builds the app
(`npm run build`) and runs `windows/scripts/screenshots.mjs`.

It covers what is on screen **without signing in** (a fresh settings folder, signed out):

- the first start (signed out, the app opens Settings: the hub with its five cards and the two
  switches under "Windows");
- a switch on the hub that flips ("Keep window on top");
- the pages behind the cards: Notion (the sign-in button), Workspaces ("Add workspace" switched
  off), Notion entry actions (a switch that flips), Appearance and Sync (its switch is off and
  can't be used while signed out);
- the way back: the back arrow and Escape lead from a page to the hub, the back arrow on the hub
  to the set-up screen "Connect to Notion";
- dark and light appearance and English and Dutch, each shown on the hub and on the set-up screen.

The window is a fixed 340 x 620 widget, so there is no narrow or wide variant. **Not covered:**
everything that needs a Notion sign-in: the timer, workspaces and their settings, recent entries,
presets. The sign-in button is never pressed (it opens the browser). The Windows app has no demo
mode, so a possible later step is a build with made-up data for these screens.

Each step is checked (the expected text is on screen) and gets a screenshot, also when it fails.
Results: the job summary, the `screenshots` artifact, and the branch `screenshots/<branch>`
(`README.md` with a table of every step, pictures in `shots/`, `app.log`), which can be read on
GitHub without downloading anything. These branches are overwritten on every run; delete old ones
whenever you like.

**How it works.** No new dependency: the script starts Electron with Chromium's
`--remote-debugging-port` and drives the page over the Chrome DevTools Protocol, with Node's
built-in `fetch` and `WebSocket` (Node 22 or newer). It finds buttons by their visible text or
aria-label and a setting card by its title, so a step like `click('Open settings')` or
`openCard('Appearance')` reads like what a person does. The pictures show
the page inside the window, not the Windows title bar. The logic that needs no window (finding the
app's page, matching labels, the report table, where the settings folder is) is in
`screenshots-lib.mjs` and unit tested in `screenshots-lib.test.mjs`. Add a step to the walk for
every fix a person can see.

To run it yourself: `cd windows && npm ci && npm run screenshots`; on Linux without a screen
`xvfb-run -a -s "-screen 0 1280x1024x24" npm run screenshots` (the settings go to a temporary
folder there). The results are in `windows/screenshots-out/`. On Windows and macOS the app uses its
normal settings folder, so the script refuses to run on a PC that already has one, unless `CI` is
set. It doesn't test the installed app: the installer smoke test does that, and its security
switches (the Electron fuses) block the debugging port by design.

## Strategy

- **Pure logic lives in `src/lib/` and gets unit tests.** Rounding, formatting and value conversion are where silent data errors would end up in the user's Notion database. They are kept free of I/O so `node --test` can cover them.
- **Cross-app compatibility is tested where it can break silently.** For example, preset values synced from Android must parse in the Windows app.
- **Regression tests for the store** pin down bugs that lost data or duplicated work: a cleared timer after a failed query, and double initialisation.
- **Security-relevant main-process logic is split into Electron-free modules** (`apiKey.cjs`, `bundlePath.cjs`) so it can be unit tested.
- **Not covered by unit tests:** the rest of the Electron main process (the installer smoke test only checks that it starts), `notionClient.cjs`, React views, and the Android app beyond the sync payload (Android lint checks API use, translations and accessibility). These are verified manually, and the `NOTION_API_BASE_URL` override exists to point the desktop app at a mock Notion server for that purpose (with `npm run dev` only; an installed app ignores it, `electron/devSettings.cjs`).

No coverage tool is configured.

## Manual checks

For each pull request (before or after it is merged: merging only waits for green CI), install the Dev installer and/or the debug APK from the CI run (both install next to the real apps, as *Time Tracker Dev* and *Time Tracker Dev*) and follow the steps in the pull request. The Android emulator tests' screenshots already show dark mode, rotation, Dutch and the largest text on an emulator; these checks are about how it looks on your own devices. Before a release, also check:

- [ ] Start and stop a timer on each platform; the Notion row gets its start, end and status.
- [ ] Dark mode on and off: text stays readable.
- [ ] Another language (Windows: Settings › Language; Android: Settings › System › Languages › App languages): all text is translated.
- [ ] After a release: install over the previous version. Settings and a running timer are kept; you are asked to sign in with Notion once (older versions used an API key).

## Reading a crash from a release APK

Release APKs are minified. Download `TimeTracker-<version>-mapping.txt` from the matching GitHub Release and decode the trace with R8's `retrace` (Android SDK `cmdline-tools/latest/bin/retrace`):

```bash
retrace TimeTracker-<version>-mapping.txt stacktrace.txt
```
