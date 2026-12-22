# Technical decisions

## 2026-12-22: Fields that could not be loaded are not empty fields

When a workspace's extra fields failed to load (the app was opened offline), entries were started
without them and Stop skipped the required check. Both apps now load them again first. If that
fails, nothing is started or stopped and a message says so; a running entry keeps running. Without
Notion a start or stop would have failed anyway.

The workspace form now saves only what was changed in it, with the merge rules of the sync, so a
change from another device that arrived while it was open stays. The synced payload did not change.

## 2026-12-22: One place writes an entry's start and end, and it writes nothing it can't check

Three audit rounds in a row found times ending up on the wrong entry or replacing each other. Each
way of stopping or changing a timer had its own order and checks, and looked up the timer on screen
again after waiting for Notion. Both apps now have one writer (`docs/architecture.md`, "Stop"): the
entry is fixed at the click and writes go out one at a time. On Android the notification uses it too.

This replaces part of the choice of 2026-12-04 below, "stopping never depends on the extra request".
When the entry can't be read, a stop now fails and can be retried, instead of possibly replacing an
end time set on another device. In practice Notion can't be reached at all then, and the stop would
have failed anyway. Rejected: a version number per entry in Notion, which would need another property
in the user's database.

## 2026-12-22: A device without workspaces leaves an empty sync server empty

A new device on which only a theme was picked uploaded its empty list when the synced settings had
just been deleted, and the devices that were still in step took it over. It now waits until it has a
workspace. The lasting solution, an id for each copy on the server, would change what the server
stores and was left out.

## 2026-12-22: Theme, language and formats go along with the Notion account, on both apps

They used to stay with the device when another Notion account signed in. They are synced, though, so
the first account's theme and language were sent to the other account's devices. They are now set
aside and brought back with the account's workspaces. Android did not set anything aside: it removed
the previous account's data, and with it changes that were not synced yet. It now does what Windows
does. The set-aside settings stay on the device (on Android also in the phone's own backup).

## 2026-12-22: What was uploaded is remembered until the server answers

When the connection dropped after the server stored an upload, the device compared later changes with
the copy from before it, and something deleted since came back. Both apps now keep what they sent and
use it in the merge. A server copy with an older date than the last one is merged instead of taken
over. The synced payload did not change. Rejected: an id per upload on the server, which would store
more there.

## 2026-12-22: A stop leaves an entry that was already stopped alone

Both apps check the entry in Notion before a stop or a new start time is written. With an end time and
a status that is no longer the running one, it keeps its end time. An entry with an end time that
still has the running status is stopped as before.

## 2026-12-22: The server dates settings from a device with a wrong clock

A device whose clock was wrong could never sync: too far ahead was refused, and behind could be. Since
a push now names the copy it was made on (`base`), its date no longer decides anything, so the server
takes it and puts its own date on it when the device's can't be right. The apps go on with the date in
the answer. Pushes without `base` (versions up to 1.12) keep "newest wins" and the old refusal, because
for them the date is all there is. Rejected: always using the server's time, which would make every
push look like another device's change to version 1.13.0.

## 2026-12-21: Settings changed on two devices are merged

Settings sync was "last writer wins" for the whole payload: a preset added on the phone disappeared
when the PC pushed a new colour a moment later. Both apps now merge the two sets, using a copy of the
settings from when the device was last in step with the server, and a push names the server copy it
was made on (`base`), so the server refuses one made on an older copy. The synced payload itself is
unchanged and `base` is optional, so older versions keep working. Rejected: merging on the server,
which would need to keep older copies of people's settings there.

## 2026-12-21: Only changed fields of a running entry are written

Both apps wrote every field on each save and so put back old values over changes made in Notion or on
the other device. They now send only what the user changed, one write at a time. Creating an entry is
no longer repeated after a server error, because Notion may have made it already and a second running
entry would appear; a rate limit is still waited out and retried.

## 2026-12-21: The plist alert in the build tools is accepted for now

A new high alert for plist (GHSA-rwwr-mcmf-whxp) made the vulnerability check fail on `main`.
plist comes with electron-builder, only for building macOS apps, and is not part of the installed
app; it is only fixed in plist 5, which electron-builder doesn't accept yet. It is on the accepted
list, like the tar alerts, with the condition for removing it (electron-builder accepts plist 5).

## 2026-12-21: A release checks CI once, and CI on main tests only the newest commit

Three changes merged one after another made a release give up: CI ran on `main` for each of them,
and the release waited (up to 20 minutes) on a runner for the run on its own commit. That waiting
cost Actions minutes, and so did testing commits that were replaced minutes later. Now:
- CI on `main` cancels an older run as soon as a newer commit arrives, as on pull requests, so a
  burst of merges only tests the newest commit.
- The release checks CI on its commit once. Green: it builds. Still running, or stopped because
  newer changes arrived: it stops within a minute and asks to run the release again once CI on the
  newest commit of `main` is green. Failed: it refuses, as before.

Wim's goal: no test runs twice and no runner sits waiting. Rejected: a longer wait (still billed
while waiting) and starting the release from CI's completion (a release needs its patch/minor/major
choice, which a CI run can't pass on).

## 2026-12-21: Lint and tests run once, not three times

Claude Code sessions run lint and the unit tests themselves before they push (CLAUDE.md,
"Workflow"), so CI on their pull requests (`claude/` branches) skips those steps and only builds,
smoke-tests the installer and APKs and audits the dependencies. Every push to `main` and every
other pull request (Dependabot) still runs everything. The release workflow no longer runs lint and
tests again: it publishes only a commit whose CI run on `main` passed, and waits up to 20 minutes for
that run while it is still going. The owner chose this to stop running the same checks in the Claude session, on
the pull request and again for the release.

## 2026-12-06: Updates come from the repository's new address

The repository moved to `wim-to/time-tracker` (it was `wimvdon/time-tracker`). The Windows app's
update source (`build.publish` in `windows/package.json`) and the links in the docs now use the
new address. Copies installed before this change still ask the old address: GitHub forwards it to
the new one and electron-updater follows the forwarding, so they keep updating, and from the next
release on they read the new address directly. The forwarding stops if a repository named
`time-tracker` is ever created under `wimvdon` again, so that name must not be reused.

## 2026-12-05: Material 3 Expressive on Android, experimental APIs included

The owner's choice, for all of his Android apps: use the newest Material 3 Expressive components,
experimental ones included. This replaces the kit's earlier rule of stable Compose Material 3 APIs
only. Android only: the Windows app keeps its own look.

- Compose BOM 2026.09.00 → 2026.12.00 (Material3 1.4.0 → 1.5.0, the first stable release with the
  Expressive components, behind `@ExperimentalMaterial3ExpressiveApi`), and compileSdk 37 → 37.2,
  which the new Compose needs (targetSdk and minSdk stay).
- The theme is `MaterialExpressiveTheme` with `MotionScheme.expressive()`.
- Choices (`ChoiceButtons`: theme and the like) are the connected button group
  (`ui/theme/ConnectedChoice.kt`) instead of the segmented button.
- The connected buttons that aren't chosen sit on `secondaryContainer` (owner's request, same day):
  Material's default for them, `surfaceContainer`, is the settings tiles' own tone, so on a tile they
  read as plain text.
- Start and Stop use Expressive's `ButtonShapes` (the pressed morph the app animated by hand
  before); Stop is now a rounded square like its icon, so the two states differ in shape, not only
  colour. Busy, they show the Expressive loading indicator.
- `ExposedDropdownMenu` moved from the box's scope to an extension in 1.5.0 (covered by the
  existing wildcard import).
- Risk accepted: experimental APIs may change name in a later Compose update; CI catches that at the
  update.

## 2026-12-05: Subtext under settings rows shows the state (Android)

The owner approved one rule for the line under a settings row, from Android's settings guidelines
(developer.android.com/design/ui/mobile/guides/patterns/settings and
source.android.com/docs/core/settings/settings-guidelines: show the status, keep explanations
brief, longer ones on a second screen). On the Settings list on Android, the rows that open a page
now show that page's state: Sync **On** / **Off**, Workspaces the number of workspaces (none: no
line), Notion entry actions **2 of 2 shown**, Appearance the theme (System, Light, Dark), Language
the chosen language. Notion still shows who is signed in. The rule itself is in `CLAUDE.md`,
"Subtext under settings rows". The logic is in `ui/SettingsSummary.kt`. The Windows app is not
changed; its settings could follow the same rule if the owner wants.

## 2026-12-04: Stopping checks required fields everywhere on Android, and reads the start again

Two audit proposals (TT-3, TT-4) the owner approved.

**Required description and fields (Android).** Only the Stop button checked "Description required"
and required extra fields; the notification's Stop and "Stop and start new" closed the entry
without them, while Windows refuses in every path. Now one plain rule
(`data/repository/StopRequirements.kt`, the same as `stopBlockedReason` on Windows) is asked by
all three. While something is missing, the notification's **Stop** opens the app on the running
timer, which shows the message, and the entry keeps running. The button's target is decided when
the notification is built, from the timer and workspace stored on the phone: since Android 12 a
service started from a notification button may not open a screen, so the service cannot refuse
and then open the app. If the stored copy changes between the notification and the tap, the
service still refuses and the notification says what to fill in. A timer started on Windows is
stored without its extra fields, so the app reads the entry from Notion before it decides: still
missing shows the message, nothing missing stops the entry as the tap asked. "Stop and start new"
also writes a description that was typed but not saved yet, as the Stop button does. No new
strings, permission or network call. Rejected: making Stop always open the app (a stop with the
app closed is the point of the button); refusing with only a line of text in the notification
(nowhere to fill the field in).

**The start is read again before a stop (both apps).** Both apps wrote the start they remembered,
so a start corrected on the phone or in Notion was put back by a stop on a device that had not
seen it. A stop now reads the entry first (`GET /pages/{id}`, one more Notion request per stop)
and uses Notion's start when it lies in another minute than the local one
(`src/lib/stopStart.js`, `data/repository/StopStart.kt`). Within the same minute the local start
stays: Notion keeps no seconds, and rounding from the cut-off copy could land on another step.
When the read fails (offline, or a date without a time) the local start is used and the stop
goes on, so stopping never depends on the extra request. Rejected: adopting the start in the
60-second refresh only (a stop within that minute would still overwrite it).

## 2026-12-04: The vulnerability check in CI covers every package of the Windows app

CI ran `npm audit --omit=dev`, which only looks at the packages that ship inside the app. Electron,
React and zustand are development dependencies (electron-builder needs Electron there, and Vite
bundles the other two), so a vulnerable Electron would not have failed the check. A second step,
`npm run audit:all` (`windows/scripts/audit.mjs`), now checks the whole tree and fails on any high
or critical advisory. The first step stays as it was.

Clean-up first: `npm audit fix` (without `--force`) took the findings from 10 (1 critical, 1 high,
8 moderate) to 7 (1 high, 6 moderate); only `package-lock.json` changed. What remains cannot be
fixed without breaking something:

- **`tar` 7.5.24, high** (18 advisories, fixed in tar 8). electron-builder (`app-builder-lib`,
  `node-gyp`) still asks for tar 7. tar runs while the installer is built, on archives
  electron-builder downloads itself, and is not part of the installed app. These 18 advisory ids
  are the only exceptions in `scripts/audit.mjs`. **Remove them when electron-builder accepts
  tar 8.** Once an excepted advisory is gone, the run shows the warning "Audit exception no longer
  needed" with the ids to remove. It does not fail: a leftover exception is no risk and would
  turn unrelated pull requests red.
- **`minimatch`, moderate** (6 findings, all inside electron-builder). The only fix npm offers is
  `--force`, which would put electron-builder back to version 24. Moderate findings don't fail
  the check.

No new package: the script uses Node.js only. Rejected: a plain `npm audit --audit-level=high` on
the whole tree (fails on tar today, and would stay red until electron-builder moves);
`npm audit fix --force` (a breaking downgrade of electron-builder); excepting the whole `tar`
package (a new tar advisory would then pass unseen); moving Electron to `dependencies`
(electron-builder refuses that). The worker's CI job has no vulnerability check at all; that is
left as it is here.

## 2026-12-04: Development settings only work when the app runs from source

`NOTION_API_BASE_URL` (a mock Notion server) and `VITE_DEV_SERVER_URL` (the Vite dev server) were
read by the installed app too. Anything able to set an environment variable on the PC could then
send the Notion sign-in to another server, or load another page in the app's window. Both are now
honoured only when the app is not packaged (`npm run dev`); the installed app, and the installed
*Time Tracker Dev*, always talk to `api.notion.com` and always load their own bundled files. The
rule is in `electron/devSettings.cjs` (plain, unit tested); `notionClient.cjs` no longer reads the
environment itself. This tightens the security setup. Nothing relied on the variables in an
installed app: the unit tests replace `fetch`, the screenshot run starts the app from source and
removes `VITE_DEV_SERVER_URL`, and the installer smoke test sets neither. Rejected: a separate
switch to allow them in the Dev installer (nobody uses it, and it would be one more way in).

## 2026-12-04: The Windows app looks like Windows 11 Settings (Fluent 2)

The owner approved mock-ups of the Windows app in the Fluent 2 style of the Windows 11 Settings
app. Settings is now a hub of setting cards; Notion, Workspaces, Notion entry actions, Appearance
and Sync each open their own page with a back arrow and the path "Settings › Page" (Back and
Escape: page to hub, hub to timer). Settings that take effect at once are switches with "On" or
"Off" beside them; check boxes remain only in the workspace form, which is saved with Save. The
theme that follows the device is called "System" in every language (it was "Auto"). On the timer,
each field has an icon in front instead of a label above, a workspace is an 8px dot instead of a
coloured stripe, presets are buttons with 4px corners, and no text is smaller than 12px. Warnings
and errors inside a screen are message bars. The set-up screens show one icon, one title, one
sentence and one button. No new dependency: the icons come from `@fluentui/react-icons`, which the
app already used, and the controls are the app's own small components on the existing `--fl-*`
colours (one colour added, `--fl-warning`, for the warning icon). Nothing changed in what is
stored, synced or sent. The Android app keeps Material 3. Details: `docs/design.md`. Rejected:
`@fluentui/react-components` for the controls (a large new dependency for a 340 px window); one
long Settings screen with headings (the old layout, too much scrolling in a small window).

## 2026-12-04: No shared DESIGN.md; this app's decisions stay in this app

`DESIGN.md` was a copy of design rules shared with the sibling apps, and choices made while
working on one app ended up as rules for all of them without the owner noticing. It is removed.
This app's own design choices are in `docs/design.md`; everything else follows Material 3 (the
`material-design-3-ui` skill). `CLAUDE.md` gained "Decisions stay in this repository": a choice
made for this app is never copied into the template or another app, or written down as a rule
for all apps, unless the owner asks for exactly that. Rejected: keeping a shared design file (it turned one app's choices into rules for
every app).

## 2026-12-03: The Windows app updates itself from the GitHub releases

The owner asked that every Windows app update itself the way Planner does. The installed Windows
app now uses **electron-updater** (part of electron-builder, which the app already uses; widely
used and maintained), the same module and settings as Planner (`electron/updater.cjs`). It reads
the public releases of `wim-to/time-tracker` on github.com and downloads the installer from
GitHub's release storage. It checks 30 seconds after start and every 6 hours, downloads in the
background, shows "Version x is ready to install" with **Restart**, and otherwise installs when
the app quits. The Dev build and `npm run dev` never check. The release now attaches `latest.yml`
and the `.blockmap`, and the installer is named `TimeTracker-Setup-x.y.z.exe` without spaces,
because GitHub renames assets with spaces and `latest.yml` would point to a file that is not
there. Versions up to 1.10.7 have no updater: the first release with it is installed by hand
once, after that it updates itself. Android still updates by installing the new APK. Rejected:
only a "new version available" link (still a manual download and install every time).

## 2026-12-03: Android emulator tests, started by hand when a change needs them

Some bugs only show on a device (a gesture, a screen that loses its state when the phone turns),
and unit tests can't see them. The android-app template and Planner now run the debug APK on an
emulator in CI; the Android app here got the same check (`.github/workflows/emulator.yml`,
`android/scripts/emulator-flows.sh`, `docs/testing.md`, "Android emulator tests"): an Android 14
emulator (Pixel 6), walked through with `adb` and `uiautomator` taps from a shell script, with a
small, tested Python helper. Every step keeps a screenshot, and the results are pushed to a
branch `emulator-results/<branch>` so they can be read on GitHub without downloading anything.
The owner chose to run it only by hand (Actions → Run workflow, or a session starts it), not on
every pull request: a run takes 10 to 15 minutes and most changes don't need a device. It is not
a required status check. No new dependency, and no app code changed (no demo mode). Without a
Notion account on the emulator it covers what a signed-out person can do: the setup screen,
Settings, the workspace form, theme, the app's own language setting, rotation and the largest
text. Everything behind the sign-in (timer, recent entries, presets, saving a workspace) is out
of scope for now; a debug-only demo mode with made-up data would be the next step. Rejected:
instrumented or Compose UI tests (they need AndroidX Test and Compose test libraries and are
harder for the owner to read than a page of screenshots) and running it on every pull request
(slower pull requests for changes that don't need it). The Windows app is not covered.

## 2026-11-24: Status bar icon keeps Material's 2dp padding

The status bar and lock screen icon (`ic_notification.xml`) drew the dial edge to edge on its
24dp canvas. Its outermost pixels were cut off at the canvas border, so the circle looked
slightly flattened on the lock screen. The dial is now 20dp wide with 2dp padding on every side,
the live area Material uses for status bar icons. Shape and cut-out hand are unchanged.

## 2026-12-03: Screenshot run for the Windows app, started by hand

Wim chose the same for the Windows apps as for the Android emulator tests: a run that only starts
by hand (Actions → Screenshots → Run workflow, or a session starts it), never on every pull
request. `.github/workflows/screenshots.yml` starts the real app on a Windows machine, walks
through the screens that need no sign-in and saves a screenshot of every step to a branch
`screenshots/<branch>` (a README table plus pictures) and as an artifact. No new dependency, as
the rules require: this app has no Playwright, so it is started with Chromium's
`--remote-debugging-port` and driven over the Chrome DevTools Protocol with Node's built-in
`fetch` and `WebSocket` (`windows/scripts/screenshots.mjs`, the testable logic in
`screenshots-lib.mjs`). The debugging port works because the Electron fuses only apply to the
packaged app and the run starts the app unpackaged; no security setting was changed, and the
installed app is still checked by the installer smoke test. The walk covers the signed-out screens
(Settings, the set-up screen) in light and dark and in English and Dutch; everything behind the
Notion sign-in is out of scope until there is a demo build. Rejected: adding Playwright (a new
dependency that needs approval, for what a few DevTools calls do), a demo mode in the Windows app
(more code in the shipped app), running it on every pull request (a Windows machine is the slow
and costly part of CI) and visual-comparison services (accounts, keys, network access).

## 2026-11-22: Icons: same padding in every app, white background, white details; colour scheme follows the icon

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

Part of the owner's icon roll-out to all apps. Time Tracker goes back to its previous icon (the
dial from before #169): a circle in orange → red → magenta with a white elapsed-time slice (35%
opaque), a white hand and a white pivot. The stopwatch with a fading slice and its soft red plate
are gone again.

- **Padding:** the launcher foreground and themed layers sit in one group (pivot 54,54, scale
  0.9724) so the dial's furthest point is 26.3 units from the middle of the 108 canvas. The
  generator (`windows/scripts/generate-icons.cjs`) writes the group; the launcher shortcut bitmap
  (`ShortcutHelper`) applies the same scale.
- **Backgrounds:** the adaptive-icon background is plain white (it already was before #169); the
  shortcuts are on white. Windows has no background: the bare dial, same tight fit as before.
- **Details:** the slice, hand and pivot stay `#FAFAFA` (slice at 35%) as in the old icon; the
  themed layer keeps the hand cut out.
- **Status bar icon:** the dial silhouette (the themed layer's shape, hand cut out), tight on the
  24dp canvas without padding, so it follows the app shape.
- **Colour scheme:** the Android fallback palette is already seeded from `#F04438`, the middle
  stop, so nothing changed. On Windows the accent follows the system's accent colour, as before.
- The `ShortcutIconColor` plate and slice helpers from #169 are removed with the plate.

## 2026-11-22: New icon: a stopwatch with a fading slice

Part of the owner's icon family for all apps: one meaningful shape with one gradient, on a soft
plate tinted with the app colour on Android (`#FEECEB` → `#FCDAD7`, never white) and with no
tile on Windows. The round dial became a stopwatch (crown and side button), and the hand and
pivot gave way to the elapsed time: a slice from 12 o'clock to the hand in the plate's colour,
fading from transparent to solid (owner's choice from three mockups, round 21, with the fade as
the owner's own addition). Android draws the fade with a sweep gradient; the reference
`icon.svg` approximates it with a linear one. The status bar icon is now the generated themed
stopwatch instead of Material's clock, and the launcher shortcuts draw the same stopwatch in the
workspace colour on a plate of that colour (`ShortcutIconColor.plateArgb`).

## 2026-11-13: Recent entries say when they couldn't load; readable tertiary text on Windows

From an antislop accessibility pass, run against the Windows app in a browser.

- **A failed load of recent entries now says so, with Retry, on both apps.** Before, a failed
  query was ignored and the section disappeared, as if there were no entries. The message shows
  only when a query failed and nothing is left to show; entries from a workspace that did load are
  shown as before (`RecentEntriesLoad` on Android, `recentEntriesFailed` in the Windows store).
- **Windows: light theme tertiary text from 0.446 to 0.58 black.** Fluent's value is 3.2:1 on the
  app background, under WCAG AA's 4.5:1, and it is used for small text (headings, hints, entry
  times). Dark mode's was already 5.7:1.
- **Windows: icon buttons are at least 28 px and named.** Refresh and Settings were 20 px (WCAG 2.2
  asks for 24), and the Settings back arrow was read out as "left arrow"; it is now "Back".
- **Start and Stop labels reach 4.5:1 on both apps.** A workspace colour behind white text was
  only darkened to 3:1 (the bar for icons and edges), so "Start" could be hard to read on a light
  workspace colour. The fill now aims at 4.5:1 for text (`WorkspaceFill` on Android,
  `getWorkspaceSolidFillColor` on Windows, same maths, both tested). The default green is darker
  (Android `#188038`; Windows `emerald-700`), and on Windows hover and press darken instead of
  lighten, so the label never drops under 4.5:1 while the pointer is on it.
- **Kept:** Windows buttons keep the arrow cursor, as native Windows (Fluent) buttons do.

## 2026-11-01: Claude Code sessions don't build the APK before pushing

Sessions ran `./gradlew testDebugUnitTest lintDebug assembleDebug` before every push, and CI then
runs the same and more. The APK built in the session was never used: the owner installs the one
from CI. Sessions now run only the unit tests and lint, which catch nearly every problem and
compile the app's code and resources. CI still builds the debug and release APKs, so a packaging
problem still turns the pull request red. Rejected: no local checks at all (every test or lint
failure would then cost a CI round trip).

## 2026-10-31: Settings sync through the worker instead of a Notion page

The owner asked to sync settings through the worker instead of the JSON code block on a Notion
page. Setting up the page took several steps on every device (create, pick a parent page, load
it elsewhere), and the page had to be shared with the app. Now sync is a switch, on by default,
and works as soon as you are signed in. The worker keeps one copy per Notion workspace and user
(it asks Notion `/users/me` who the token belongs to), in a SQLite-backed Durable Object per user:
nothing to set up in Cloudflare, and two devices writing at once can't overwrite each other's
check. Same payload and last-writer-wins rule as before; the server refuses a push older than
its copy and returns that copy. **Delete synced settings** removes it. `PRIVACY.md` lists what is
stored (owner approved storing settings on the server).

- **The old sync page is ignored** (owner's choice): the first device to sync uploads its own
  settings; a new install with no settings never uploads.
- **Rejected:** Cloudflare KV (needs a namespace created by hand and is only eventually
  consistent); keeping the Notion page as an option (two ways to sync); storing per device
  instead of per user (the point is sharing between devices).

## 2026-10-31: Sign in with Notion instead of an API key

The owner asked for Notion's sign-in (OAuth) instead of pasting an internal-integration API key.
Notion's token exchange needs a client secret, which can't be kept safely inside a downloadable
app, so a small Cloudflare Worker (`worker/`, `https://timetracker.wim.to`) holds it and does
only the code swap and token renewal. Sign-in stores nothing; a signed `state` carries what it needs.
The apps prove they started the sign-in with a PKCE-style verifier (Notion's OAuth has no PKCE of
its own), so a caught link or code is useless to anyone else. Windows gets the code back on a
local `127.0.0.1` port (no protocol registration, nothing that clashes with the Dev build);
Android through an app link with a separate scheme for the Dev build. Pasting an API key was
removed (owner's choice): one way in, and the next step, settings sync through the worker, needs
a signed-in Notion user. Existing users sign in once; their settings stay.

- **New network address and server**, approved by the owner: `PRIVACY.md` lists it. The worker
  has no npm dependencies. Cloudflare deploys it straight from this repository (Workers Builds,
  connected in the Cloudflare dashboard by the owner), so GitHub holds no Cloudflare token; its
  tests run in CI ("Worker").
- **Rejected:** a custom URL protocol on Windows (registry changes, and the Dev build would fight
  the real app for it); storing state in Cloudflare KV (not needed with a signed state); keeping
  the API key as a fallback (two ways to sign in, and no user identity for sync).

## 2026-10-17: Drag handles, and a workspace is removed only after asking

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

A design review of the sibling apps found four ways to put a list in order. The shared rule in `DESIGN.md` ("Reordering") is now a drag handle at the end of each row (`ui/theme/Reorder.kt`), so on Android workspaces (Settings) and presets (Manage presets) are dragged instead of moved with up and down arrows; screen readers keep Move up and Move down. Manage presets lists presets as rows instead of a card each, with full 48dp buttons. Removing a workspace happened at once, with no way back, and took its presets along: it now asks first in both apps, and on Android it moved into the workspace's editor (Remove workspace at the bottom), as presets already did. The error banners on the timer use the shared banner shape (`AppShapes.Group`), the timer and editors keep a readable width on wide windows (`Layout.kt`), and "Dismiss" became "Close" as in the other apps. Windows keeps its up and down buttons: dragging is the Android pattern, and the Windows app follows Fluent. Rejected: Undo instead of a confirmation (the presets go with the workspace, and they are spread over several screens).

## 2026-10-17: Less help text

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

The owner found the app over-explanatory; the shared rule is in `DESIGN.md` ("Wording"): help text only says what the screen can't. Removed: the first-launch banner in Settings on both apps (the timer screen now says what to set up and leads there). Shortened: the sync "not connected" line, the extra-fields hint and (Android) the Dynamic color line. Kept: consequences, privacy notes and setup steps. Rejected: removing every hint (the remaining ones say something the screen doesn't).

## 2026-10-16: Setup needed fills the timer screen

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

Without an API key or a workspace the timer screen showed a small banner above a timer that couldn't start. It was easy to miss, and Material 3 asks an empty screen to say what it means and offer the next step. Both apps now show one centred state instead of the timer: an icon, "Connect to Notion" (or "Add a workspace"), one sentence and an "Open settings" button. Noter for Notion uses the same words for the same setup. Android uses the shared `ui/theme/EmptyState.kt` (`DESIGN.md`, "Empty and setup states"); Windows keeps its Fluent look with the same layout. The choice of step lives in `setupStep.js` / `SetupStep.kt` with tests. Rejected: a larger banner above the timer (still a screen full of controls that do nothing) and opening Settings automatically on first start (surprising, and it hides what the app is for).

## 2026-10-16: Android: settings as one list, list rows for timers, full touch targets

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

A Material 3 audit (owner's request) of the Android app. Settings are one list with section
headers instead of collapsed cards (shared `SettingsKit.kt`); workspaces are list rows (tap to
edit). Active timers and recent time entries were a card each, which Material 3 lists as an
anti-pattern; they are now list rows, with the workspace colour as a dot. Their icon buttons were
shrunk to 36dp and the preset chips had their minimum touch size switched off, both below the
48dp that Android's accessibility rules require; both now keep the full size. The Windows app is
unchanged. Rejected: keeping workspace-tinted cards for recent entries (the dot carries the
colour without boxing every row).

## Android: keyboard room and Material 3 time picker (2026-10-15)

The app targets Android 15+ and draws edge to edge, so the system no longer shrinks the screen when the keyboard opens (`adjustResize` has no effect). Every Android screen with text fields now adds the keyboard to its content insets (`ScaffoldDefaults.contentWindowInsets.union(WindowInsets.ime)`), so the focused field scrolls into view. The time fields use the Compose Material 3 `TimePickerDialog` instead of `android.app.TimePickerDialog`, which drew in the old platform style with a teal-green accent. Rejected: opting out of edge-to-edge (not possible for apps targeting Android 15+) and theming the platform dialog (still the old look).

## Running timer description saves while typing (2026-10-15)

Both apps save a running timer's description 800 ms after the last keystroke, besides on Enter/Done, leaving the field and Stop. An emptied field waits for Enter/Done, Stop or (Windows) leaving the field, so the page does not get the date as title halfway through retyping. Android starts the description with a capital letter. Rejected: saving on every keystroke (a Notion request per letter).

## Android backup copies only the settings file (2026-10-15)

The Android backup rules used to back up everything except the API key files. They now list only the settings file (`notion_settings`), the same allow-list approach as the template and the sibling apps: a file added later is never backed up by accident, and `BackupRulesTest` fails if the rules drift or ever include the API key. What is backed up today is unchanged (the settings file is the only other file the app writes). Rejected: keeping the exclude list (one forgotten exclusion leaks a secret into the backup).

## Phone testing doesn't block merging (2026-10-15)

The owner can't review code and can't always test a pull request on the device right away, so pull requests waited for a manual test that adds little over CI. Green CI (unit tests, lint, builds) is now enough to merge; the owner tests afterwards with the steps from the pull request and always before a release, and problems are fixed in a new pull request. Merging to `main` does not reach users: releases stay manual. Rejected: keeping the phone test as a merge gate (pull requests pile up and go stale).

## Back to GitHub Releases instead of Google Play (2026-10-14)

The owner chose to publish through GitHub Releases again, as before the Google Play entry below. One GitHub Release with the `vX.Y.Z` tag again holds the Windows installer and the signed Android APK; the Play upload job, the AAB and the `PLAY_SERVICE_ACCOUNT_JSON` secret are no longer used. The Android signing key stays the one already in the GitHub secrets, so phones that installed a GitHub APK keep updating. Trade-off: the repository is public, so anyone can download the installer and the APK. Rejected: keeping Play internal testing for Android and run artifacts for Windows (manual downloads, no update notice, and a Play developer account to maintain).

## Shared design rules have their master copy in the template (2026-10-14)

_Replaced on 2026-12-04: the shared DESIGN.md was removed; see that entry. Kept for history, not as a rule._

`DESIGN.md` was kept identical in the three sibling apps by hand, with no single place to start a change, and the copies had drifted (Snoozer was missing the Loading section; the Tracker for Simkl icon row was out of date in two apps). The android-app template (`wimvdon/android-app`) now holds the master copy; each app keeps a full copy so Claude sessions can read the rules without opening another repository, and only its "This app" section is its own. Rejected: keeping the file only in the template (sessions in an app would have to fetch it every time) and a shared library for the design kit (a new dependency and more setup than three small apps need). The design kit files (`ui/theme/`) stay in the apps.

## Android through Google Play, no GitHub Releases (2026-10-14)

The repository becomes public (free GitHub Actions minutes), and the apps should not be freely downloadable. The Release workflow no longer creates a GitHub Release. The `vX.Y.Z` tag is still created (after a successful release), and the version rules (`android/scripts/release_version.py`) are unchanged. Same setup as the sibling apps Snoozer and Tracker for Simkl.

- **Android:** a signed AAB goes to Google Play's **internal testing** track; the owner installs from Play with automatic updates and no longer needs Obtainium. Uploaded with `r0adkll/upload-google-play` (approved by the owner), a widely used action, pinned to the v1.1.5 commit, in its own job with read-only GitHub access that runs only after both apps passed. The tag is created by a separate job afterwards, so a failed run leaves no tag and can be re-run. Rejected: a hand-written upload script against the Play Developer API.
- **Windows:** no public download at all (the owner's choice). A release's installer is a file of the workflow run (kept 90 days), downloaded by hand. Trade-off: no update notice and manual installs; once the repository is public, anyone signed in to GitHub can download run artifacts. Rejected: a GitHub Release with only the installer (public download); the Microsoft Store (a much larger change).
- **A new Google-generated app signing key** (Play App Signing), not the key shared with the owner's other apps; the existing key is only the upload key. Cost: the GitHub-installed Android app must be uninstalled once, losing the saved API key and settings (time entries are in Notion). Rejected: giving Google the shared key, which ties the three apps' signing together.
- **A build-only run (`none`) still produces a Dev installer, an APK and an AAB**, the AAB for the first upload by hand, with versionCode 1 so they can never update an installed app.
- Selling the apps later would need Google's billing library (a new dependency) and a way to sell the Windows app; not part of this change.

## All rights reserved, no open-source licence (2026-10-14)

The repository becomes public so GitHub Actions minutes are free, but the code is not meant to be reused: the apps may become paid later. `LICENSE` is therefore a plain copyright notice ("all rights reserved"): the source can be read, but not copied, modified, distributed or sold without written permission. Without any licence the default is the same under copyright law; the explicit notice makes it clear to readers. Rejected: MIT, Apache 2.0 and GPL, which would let anyone reuse the code or publish their own build. Note that by GitHub's terms of service, other GitHub users may still view and fork a public repository on GitHub itself; that grants no other rights.

## Aligned with the windows-electron-app and android-app templates (2026-10-14)

The repository now follows the rules and workflows of the private `wimvdon/windows-electron-app` and `wimvdon/android-app` templates, like the sibling apps Snoozer and Tracker for Simkl.

- **Rules and process:** `CLAUDE.md` for Claude Code sessions, a plain-language pull request template with PC and phone test steps, weekly Dependabot updates (npm in `windows/`, Gradle in `android/`, GitHub Actions), `PRIVACY.md`, `.editorconfig`.
- **CI** runs on pull requests *and* on pushes to `main` (as in the templates; previously pull requests only), cancels outdated runs, and the Android job now also runs **lint** (errors fail, no baseline) and the release-script tests, and attaches `TimeTracker-<version>-debug.apk` unzipped. Lint found 5 errors, fixed in code: Compose string lookups now use `LocalResources`, and the "timer stopped" broadcast names the app's own package, so other apps can no longer receive the Notion page ID it carries.
- **Release workflow** restructured like the templates: a *plan* job with tested version maths (`android/scripts/release_version.py`), the Android signing key checked before the build (`decode_keystore.py`, `VerifySigningKey.java`), tests and lint before the signed build, and a separate *publish* job, the only one with write access, that uses `gh release create` instead of a third-party action.
- **Android debug builds use `applicationIdSuffix = ".debug"` and the name "Time Tracker Dev"**, so a pull request's APK installs next to the released app with its own settings and API key, like the Windows Dev installer.
- **Node.js version in `windows/.nvmrc`** (24), used by CI and development.
- **`sandbox: true`** is set explicitly on the window (the Electron default), as in the template, so it can't be switched off by accident.
- **Android sources moved from `src/*/java/` to `src/*/kotlin/`**, the template's layout.
- **Kept on purpose, unlike the templates:** the Windows app stays JavaScript with Tailwind and Fluent icons rather than TypeScript, Fluent UI components and electron-vite, and has no Playwright end-to-end tests; moving would be a rewrite of a released app, and the installer smoke test already starts the real packaged app on Windows. Android `minSdk` stays 26 (Android 8.0) instead of 31 so existing users keep getting updates. Six languages instead of two.

## No backend: clients call Notion directly

Each user creates their own Notion internal connection and pastes the token into the app.

- **Why:**
  - There is no server to host, secure or pay for.
  - Data never passes through a third party.
  - An internal connection needs no OAuth app review.
- **Trade-offs:**
  - Setup is manual: create the connection, then share the page with it.
  - Every device holds the token.
  - Rate limits (about 3 requests/s per integration) are shared by all of a user's devices.

## Notion as shared state, not just storage

A timer is "running" because its Notion page has the *running* status. There is no separate running-timer record. That makes cross-device behaviour fall out naturally:
- A timer started on the phone shows up under **Active timers** on the PC and can be adopted there.
- Stopping on either device is detected by the other within a minute.

The cost is the 60-second polling loop. Notion has no push or webhook channel for internal integrations that a desktop or phone client could receive.

## Settings sync through a JSON code block

*Replaced on 2026-10-31 by sync through the worker (see that entry). Kept for the history.*

The settings (workspaces, presets, preferences) are a single JSON document in a code block on a user-chosen page.

- **Discarded alternative:** a Notion database with one row per setting or workspace. It would need a schema, many requests per sync and conflict handling per row. A code block is one read and one write.
- **Page creation:** Notion rejects `parent.workspace` for internal integrations, so the sync page is created inside an existing page the user picks.
- **Size limit:** the JSON is chunked into 2000-character `rich_text` segments because of Notion's per-segment limit.
- **Conflict resolution:** whole-payload last-writer-wins by `updatedAt`. Simple and predictable; concurrent edits to different settings on two devices lose one side. This was accepted because settings change rarely.
- **Not synced:** the API key, so a leaked sync page never exposes credentials. Device-only settings (always on top, start with Windows, Android dynamic colour) aren't synced either.

## Two native-feeling apps instead of one cross-platform codebase

Windows uses Electron + React; Android uses Kotlin + Compose. Each app uses the platform feature that makes the timer usable:
- **Windows:** tray icon, Mica, always-on-top mini window, start with Windows.
- **Android:** foreground-service notification with Stop, launcher shortcuts, Material You.

The price is duplicated logic (Notion client, rounding, sync, preset rules). The code compensates by mirroring comments and rules across both apps, and by making each app read the other's sync variants (locale tags, preset value shapes).

## Rounding at stop, with a minimum duration

Entries are created with the exact start time. When stopping, both start and end are rounded to the nearest N minutes (5, 10 or 15; half rounds up), and the end is at least `start + N`.

- **Exact start while running:** the running entry, and the elapsed time shown, is truthful.
- **Rounding at stop:** the stored entry still matches what the user's existing Notion Start/Stop button formulas produced, which `rounding.js` replicates.
- **Minimum duration:** a quick start/stop still records one billing unit.

## Notion sign-in handling

*Since 2026-10-31 the apps store a Notion sign-in (access and refresh token) instead of an API key, in the same encrypted places; see the entry of that date. The notes below describe how the storage was chosen.*

### Windows

- The token is only used for requests in the Electron main process. The renderer receives it through `store:get` because the Settings screen shows the field, and reaches Notion only through named IPC channels.
- **At rest, the token is encrypted with Electron's `safeStorage`** (`electron/apiKey.cjs`), which on Windows uses DPAPI: only the same Windows user on the same PC can decrypt it, without extra native modules. A plain token saved by an older version is moved over on start-up. If the settings file is copied to another PC or user, the token can't be decrypted and must be entered again. If encryption is ever unavailable, the token falls back to the old plain field so the app keeps working.
  - *Replaced (2026-10-14):* earlier versions relied only on electron-store's `encryptionKey`, a key embedded in the source. That stays on for the rest of the file, but it is **obfuscation, not security**: anyone with the file and this repository can decode it.
  - *Downgrading* to an older version loses the saved token (that version can't read the encrypted field); enter it again.

### Android

- The token is in EncryptedSharedPreferences (AES-256-GCM, key in Android Keystore) and is excluded from cloud backup and device transfer.
- If the keystore is corrupted (known on some devices after restore), the app recreates the encrypted file, then falls back to plain private prefs so it keeps working instead of crashing. Users may have to re-enter the key.

## Rate limiting: retry and cache

Loading a workspace fires several calls at once: schema, related pages, users, and running and recent queries for every workspace. That easily exceeds Notion's rate limit.

- **Retry (both clients):** 429 and 5xx are retried with `Retry-After` or exponential backoff (up to 4 attempts).
- **Cache (Android):** `NotionRepository` caches schemas, related-database pages and users for 60 s and serves a stale copy when a refetch fails. Showing the last known schema beats showing fields without options.

## Never lose a running timer

Several deliberate choices protect against silently losing time:

- **Failed stop:** the local timer is kept and an error is shown. On Android the notification switches to a "stop failed" state so the user can retry. Previously an offline stop cleared the timer while the Notion entry ran on forever.
- **Failed running-timer query:** the active timer is not cleared (covered by `useStore.test.js`).
- **Just-stopped timers:** filtered out for 60 s because Notion's query can return them briefly. Otherwise they would be re-adopted.
- **Pending edits:** flushed before the stop request.
- **Deleted page:** detected and shown as a dialog, not a generic error.

## Android foreground service with `specialUse`

A visible, live-updating notification with a working **Stop** button is the core Android feature. It has to work while the app is closed, and the service stops the entry in Notion itself. None of the predefined foreground service types fits a user-started work timer, so it uses `specialUse` with subtype `timer`.

## Data model evolution without schema versions

Stored shapes are migrated when read:
- `migratePropertyMap` and `migrateActiveTimer` on Windows;
- kotlinx.serialization with `ignoreUnknownKeys` and defaults on Android;
- `withPresetTitles` in both apps.

Older settings files, and sync payloads written by an older app on another device, load without a migration step. This was chosen over versioned migrations because the same data arrives from two apps that may be on different versions.

Android uses **kotlinx.serialization** for everything: stored settings and the sync payload as `@Serializable` classes (default values for missing fields), and Notion responses as `JsonElement` trees read through null-safe helpers. Notion request bodies keep their `null`s, because Notion reads an explicit `null` as "clear this field".

## Desktop details

- **Coloured tray icon:** tinted per pixel from a template PNG and re-encoded with a ~40-line PNG encoder in `main.cjs`, avoiding a native image dependency.
- **Single instance:** `requestSingleInstanceLock` plus `--preset=<id>` lets desktop shortcuts start a preset in the already-running app.
- **Installer:** one-click, per-user NSIS, so no admin rights are needed. App data is kept on uninstall so reinstalling preserves settings. The installer isn't code-signed, which means SmartScreen warns; a certificate costs money and the audience is small.
- **Language:** tray strings live in the main process, keyed by language subtag, because the renderer's i18n isn't available there.

## Electron security hardening (2026-10-14)

Following the Electron security checklist, beyond process isolation and the CSP:
- **`app://bundle/` instead of `file://`:** the UI is served by a custom protocol that only maps to files inside `dist/` (`electron/bundlePath.cjs`, unit tested against `../` tricks), so the page can't read other local files. This also allows the `grantFileProtocolExtraPrivileges` fuse to be off.
- **IPC sender checks:** every `handle()`/`on()` channel in `main.cjs` ignores or rejects messages that don't come from the app's own page.
- **IPC input checks (2026-12-04):** what the page sends is checked before use (`electron/ipcValidation.cjs`, unit tested): Notion ids must be 32 hex characters because they become part of a Notion address, other values are checked by type, and a settings key is judged by its first part, so `notionAuth.accessToken` can't reach the stored sign-in.
- **Request time limit (2026-12-04):** a Notion call that gets no answer within 30 seconds fails with a message instead of waiting forever (`electron/notionClient.cjs`).
- **Blocked permissions:** permission requests (camera, notifications, …) and `<webview>` are refused; the app uses none of them.
- **Electron fuses** (`package.json` → `build.electronFuses`): no `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` or `--inspect`, cookie encryption on, and the app only loads from its integrity-checked `app.asar`.

## Packaging, lint and installer tests (2026-10-14)

- **Only main-process packages are runtime dependencies** (`electron-store`). React, Fluent icons and Zustand are bundled into `dist/` by Vite, so they are dev dependencies and no longer shipped a second time inside the app: the packaged app code went from 119 MB to 1.9 MB.
- **ESLint** with the recommended rules and the classic React hook rules (`rules-of-hooks`, `exhaustive-deps`). The newer React Compiler rules (`set-state-in-effect`, `refs`) are left off: they ask for rewrites of working effect code, which is riskier than the warnings are worth without a UI test suite. The UI is forbidden from importing Node.js or Electron.
- **Dev builds install next to the real app.** `npm run dist:dev` (`electron-builder.dev.cjs`) builds *Time Tracker Dev*, with its own app ID, Start menu entry and settings folder, so testing a pull request never touches the real settings, token or running timer.
- **The installer is tested on Windows in CI.** `windows/scripts/smoke-test-installer.ps1` installs it silently, starts the installed app (with the fuses on), checks its window, and uninstalls it, on every pull request and before every release.
- **Node.js 24**, the current LTS, in CI and for development. npm 11's `allowScripts` in `package.json` only lets esbuild run its install script.

## Releases from CI only

GitHub Actions builds both apps from a tag and publishes them together, so the Windows and Android versions always match.

- **Version:** derived from the tag; the Android version code is `major × 10000 + minor × 100 + patch`, so it always increases with semver.
- **Signing:** the key comes from environment variables, so no keystore file or password is ever in the repository.
- **Without secrets:** non-publishing runs fall back to a debug APK, so forks and PRs still produce artifacts.
- **Refusal rules (2026-10-14):** the workflow refuses to publish from outside `main`, when the tag or release already exists, when the version isn't higher than the previous release (Android would refuse the update), or when nothing changed since the previous release. A build-only run builds the Windows *Dev* app, so trying it never replaces the installed app.
- **Local builds:** the local `build.bat` scripts were removed in favour of Releases. A local APK has a different signature, which caused install conflicts with released builds.

## electron-store 8 and @vitejs/plugin-react 4 held back (2026-10-14)

Two Dependabot major updates were merged with red CI and reverted:

- **electron-store 11** is ESM-only (since 9). `electron/main.cjs` is CommonJS, so `require('electron-store')` returned a module object instead of the class and the installed app showed an error window at launch (caught by the installer smoke test). Moving up needs the main process to load it with `import()` or to become ESM.
- **@vitejs/plugin-react 6** requires Vite 8; the app uses Vite 6, so `npm ci` refused to install. Moving up needs Vite upgraded first (plugin-react 5.2 supports Vite 6 to 8).

Merge either update only when all three CI jobs, including the installer smoke test, are green.

## App name "Time Tracker" and app ID `to.wim.timetracker` (2026-11-06)

- **Name:** the installed apps are called *Time Tracker* everywhere (Start menu, window, installer, settings folder, sign-in pages); the Dev builds are *Time Tracker Dev*. Only store listings and the project itself use *Time Tracker for Notion*. Android was already called *Time Tracker*; Windows was *Time Tracker for Notion* up to v1.8.
- **App ID** on both platforms is `to.wim.timetracker` (the owner's domain, wim.to), replacing `com.impca201.notiontimetracker` (Android) and `com.wimvandonck.notiontimer` (Windows), before the Play Store release. Never change it again.
- **Android:** a new application ID is a new app to Android. Phones with v1.8 or older keep that app; it does not update. Install the new one, sign in with Notion again (settings come back through settings sync), then uninstall the old one.
- **Windows updates in place.** The installer keeps the old installer ID (`nsis.guid` in `package.json`, the value electron-builder derived from the old app ID; the Dev build keeps its own in `electron-builder.dev.cjs`), so it replaces the installed *Time Tracker for Notion* instead of installing a second app. The first start moves `%APPDATA%\Time Tracker for Notion` to `%APPDATA%\Time Tracker` (`electron/dataFolder.cjs`), so settings and the Notion sign-in carry over. Taskbar pins of the old app point to its old file and need pinning again. `electron/buildConfig.test.cjs` checks these values.
- **Not renamed:** the sign-in link schemes (`timetrackerfornotion://`, worker), the Android data file names and the electron-store key, because changing them would break sign-in or stored data for no visible gain.

## Sign-in server address `timetracker.wim.to` (2026-11-06)

The apps use `https://timetracker.wim.to` instead of `https://timetracker-signin.wim.to`; Notion's redirect URL is `https://timetracker.wim.to/callback`. The worker answers on both addresses (`worker/wrangler.toml`) and builds Notion's redirect URL from the address it is called on, so versions up to 1.8 keep signing in and syncing on the old address (Notion keeps both redirect URLs). Synced settings are stored per Notion user, not per address, so both reach the same data. Remove the old address once no device runs 1.8 or older.

## Timer notifications through Firebase Cloud Messaging (2026-11-06)

A timer started on Windows shows its notification on the phone (owner's request). Android has no other reliable way to wake an app in the background than a push message from Firebase Cloud Messaging (FCM), so:

- **New dependencies (owner approved):** `com.google.firebase:firebase-messaging` (through the Firebase BoM 35.1.0) and Google's `com.google.gms.google-services` Gradle plugin 4.5.0, both Google's official, widely used tools. Firebase pulls in an old AndroidX Fragment (1.1) that lint rejects for `registerForActivityResult`, so `app/build.gradle.kts` requires Fragment 1.9.1 (a version constraint, not a new library). No analytics or Crashlytics: `firebase_analytics_collection_deactivated` is set, and FCM auto-init is off, so no push token exists before the app asks for one.
- **New network access (owner approved):** the phone talks to Firebase; the worker to `oauth2.googleapis.com` and `fcm.googleapis.com`. Firebase adds the Android permissions network state, wake lock and `c2dm.permission.RECEIVE` (listed in `PRIVACY.md`).
- **`android/app/google-services.json` is committed.** It names the Firebase project and holds a client API key that Google designs to ship inside the app: it only identifies the project and is not a secret. It has both the released and the Dev app.
- **The worker sends the messages** with the FCM HTTP v1 API, signing a JWT with the service account key in the Cloudflare secret `FCM_SERVICE_ACCOUNT` (WebCrypto, no library). It stores only each phone's push token per Notion user (at most 10, in the same Durable Object as the synced settings, owner approved), never the timer. Without the secret it sends nothing and answers normally.
- **Tied to settings sync, no extra switch:** with sync off, Windows sends nothing and the phone unregisters, so nothing about timers reaches the server. Deleting the synced settings also removes the phones.
- **The phone never replaces its own timer** with one from elsewhere, and removing a notification for a timer stopped on Windows writes nothing to Notion.
- **Only Windows → Android.** Windows has no push channel; it already notices a timer stopped on the phone with its 60-second refresh.

## Android: grouped look and settings as pages (2026-12-04)

Wim liked the look of another app of his (grouped rounded tiles, bold titles) and asked for it in the Android app, keeping Time Tracker's own colours and icon. Settings rows now sit on tiles in `surfaceContainer` with 20dp outer and 4dp inner corners and 2dp gaps; screen titles are bold; the Back button of a settings page sits in a round container; switches show a check when on. The timer's and the preset editor's field cards take the same tile colour and 20dp corner; nothing else on the timer screen changed.

- **Settings is a list of pages.** It was one long page of six sections and is now six rows that each open a page (`SettingsPage`, route `settings/<page>` in the existing navigation graph, so the open page survives rotation and a restart by Android). No setting was added, removed or renamed, and the page titles are the old section titles.
- **Choices.** Language and date format were outlined drop-down fields; they are now rows that show the value and open a list. Time format is a pair of connected buttons, like the theme.
- **No new library**, and only stable Material 3 components. Rejected: the experimental Material 3 Expressive list components, because the same look is possible with stable ones.
- **The emulator flows** (`android/scripts/emulator-flows.sh`) follow the new pages and also check that a page stays open when the phone is turned.
- The Windows app is unchanged. Details are in `docs/design.md`.

## Windows: settings belong to one Notion account (2026-12-04)

A check of every app that works with accounts, after one account's data showed up in another in a different app. On Windows the workspaces, presets, running timer and sync times stayed in the settings file after signing out. Signing in to a different Notion account (or the same user in another Notion workspace, also through **Choose pages**) kept them: the app showed the first account's workspaces and, with sync on, uploaded them as the second account's settings, which the phone then took over. The sync server itself was fine: it files settings under the Notion workspace and user it reads from the token.

- **The settings file records whose they are** (`dataAccount`, "<Notion workspace id>:<Notion user id>", the server's own key). The app asks Notion (`GET /v1/users/me`) before a new sign-in is saved. No change to how the sign-in is stored, to the synced payload or to the worker.
- **Another account: set aside, not deleted.** The previous account's workspaces, last used workspace and sync times move to `otherAccountsData` and come back when that account signs in again. Rejected: deleting them, because with sync off they would be gone for good after one look at another account. The running timer is not set aside; the app finds it again in Notion.
- **The same account keeps everything**, as before, also across sign-out.
- **Not known whose (an install from before this):** the settings are taken to be the account's that is signed in at the first start, or else the first that signs in. Rejected: emptying them, which would wipe every existing install's workspaces once.
- **If Notion can't be asked, the sign-in fails.** Going on without knowing could mix two accounts.
- **Requests belong to their sign-in.** A request still under way across a sign-out or new sign-in used to be retried with the new sign-in's token (so the first account's settings could be stored under the second). It now ends as "not signed in"; the UI also ignores late answers for the previous account.
- This PC's preferences (theme, language, formats, window options, sync on or off) are not the account's and stay.
- The Android app has its own entry below.

## Android: another Notion account never gets the previous one's data (2026-12-04)

Signing out kept the workspaces, presets, active timer and sync timestamps on the phone, and signing in did not look at who signed in. A different Notion account then saw the previous account's workspaces and running timer, its settings could be uploaded into the new account's synced settings (when that account had none, or older ones), and the Stop button of a notification left behind would write to the old entry with the new sign-in. The same happened with settings restored from Android's backup.

- **The data has an owner.** The Notion workspace ID and user ID are stored next to it (`account_owner` in `notion_settings`, so it travels with the backup). The user ID comes from Notion's `GET /users/me` right after sign-in: one more call to `api.notion.com`, no new destination. The sign-in server's answer only has the workspace.
- **Checked when a sign-in finishes, before it is stored** (`AccountSwitch`, called from `NotionSession.completeSignIn`): same account → keep everything; different account → remove the account's data, the notification, shortcuts and caches first.
- **Signing out still removes nothing.** People sign in again to choose other pages or after an expired sign-in, and with sync off the workspaces exist only on the phone. Rejected: wiping on sign-out.
- **In doubt, keep.** When Notion can't be asked for the user, only the workspace is compared. Rejected: failing the sign-in, or wiping, on a network hiccup.
- **A request never changes account.** A Notion call that started under an earlier sign-in and is refused is not retried with the token of the account that is signed in now (`NotionSession.refresh` only hands the new token to calls of the same sign-in).
- **Not covered:** data left on a phone by an earlier account before this version can't be told apart and is taken as the current account's. The Windows app got its own fix for the same gap.
