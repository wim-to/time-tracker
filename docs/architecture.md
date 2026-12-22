# Architecture

## General design

The repository holds two independent clients with the same feature set. Each client calls the Notion REST API directly with the user's own Notion sign-in. The only server of its own is a small Cloudflare Worker (`worker/`) that holds Notion's client secret ([Sign in with Notion](#sign-in-with-notion)) and keeps each user's synced settings ([Settings sync](#settings-sync)).

```
                     ┌────────────────────────────────────────────┐
                     │                Notion API                  │
                     │  Time Entries DB(s)  ·  Projects DB  ·     │
                     └───────────▲───────────────────▲────────────┘
                                 │ HTTPS             │ HTTPS
           ┌─────────────────────┴───┐   ┌───────────┴────────────────────┐
           │ Windows (Electron)      │   │ Android                        │
           │ main: notionClient.cjs  │   │ NotionClient → NotionRepository│
           │   ▲ IPC (preload)       │   │   ▲                            │
           │ renderer: React+Zustand │   │ TimerViewModel / Settings VM   │
           │ tray, window, store     │   │ Compose UI · Foreground service│
           └─────────────────────────┘   └────────────────────────────────┘
```

Notion plays two roles:

1. **System of record:** every timer is a page in a user-chosen *Time Entries* database.
2. **Shared runtime state:** a timer is "running" when its status property equals the workspace's *running* option. Any device can list, adopt or stop it.

The two codebases share no code. They agree on Notion page shapes and the sync payload format, and both read each other's variants (locale tags, preset value shapes).

## Domain model

| Concept | Meaning |
|---|---|
| **Workspace** | One Time Entries database plus its configuration. It holds a `propertyMap` (which title, date, status and relation properties to use, and which status options mean *running* and *done*), an optional projects database, rounding minutes, extra fields (`extraProps`), presets, colour and *description required*. |
| **Time entry** | A Notion page. **Start:** title = description, date = `{start}`, status = *running*, optional relation, extra properties. **Stop:** date = `{start, end}` and status = *done*. |
| **Active timer** | Locally persisted pointer to the running page: page id, rounded and raw start, workspace, property map and extra values. It lets the app survive restarts. |
| **Preset** | A named description plus extra values in a workspace. One click selects the workspace, fills the form and starts. |

## Windows app components

| Component | File | Responsibility |
|---|---|---|
| Main process | `windows/electron/main.cjs` | Window: 340×620 content area (less on a short screen), non-resizable, always on top optional, Mica on Win 11 22H2+. Tray icon tinted with the running workspace colour (in-process PNG encoder). Tray menu: open, stop, up to 10 presets, quit. Also: single-instance lock, `--preset=` / `--hidden` arguments, start with Windows, electron-store. Registers all IPC handlers. |
| Notion client | `windows/electron/notionClient.cjs` | Every REST call: retry with backoff on 429/5xx (honours `Retry-After`), pagination, sync payload encoding. |
| Preload bridge | `windows/electron/preload.cjs` | Exposes `window.notionAPI` through `contextBridge`. Queues preset requests that arrive before the renderer subscribes. |
| Store | `windows/src/store/useStore.js` | Zustand store with all app logic: init and migrations, start/stop/update timer, running and recent lists, presets, sync, theme, toasts, and the 60-second refresh loop. |
| Views | `windows/src/views/Timer.jsx`, `Settings.jsx` | The two screens. |
| Pure helpers | `windows/src/lib/*.js` | Rounding, date formatting, Notion value builders and parsers, colour variants, i18n, schema helpers, preset titles. All unit-tested. |

## Android app components

| Component | Package / file | Responsibility |
|---|---|---|
| `TimeTrackerApp` | root | Creates the singletons: `SettingsRepository`, `NotionRepository`, `SettingsSyncer` |
| `NotionClient` | `data/api` | OkHttp calls, same retry policy as Windows. Request JSON keeps `null`s, because Notion reads `null` as "clear". |
| `NotionRepository` | `data/repository` | Passes the sign-in (`NotionSession`) to every call. Caches schemas, related pages and users for 60 s, and serves stale data when a refetch fails. |
| `SettingsRepository` | `data/repository` | DataStore `notion_settings` for workspaces and the active timer (JSON via kotlinx.serialization) and display settings. The Notion sign-in is in EncryptedSharedPreferences. |
| `NotionSession` | `data/repository` | Sign in with Notion and token renewal (same rules as Windows `notionAuth.cjs`); `AuthClient` (`data/api`) talks to the sign-in server |
| `SettingsSyncer` | `data/repository` | Settings sync through the worker (`SyncClient` in `data/api`, rules in `SyncDecision` and `SyncMerge`), shared by Settings and the timer refresh loop |
| `TimerViewModel` / `SettingsViewModel` | `viewmodel` | All screen logic: start/stop, rounding, presets, running and recent lists, 60 s refresh |
| `TimerForegroundService` | `service` | Ongoing notification with live elapsed time and a **Stop** action. Stops the entry in Notion itself, so it works with the app closed. |
| `ShortcutHelper` | root | Up to 4 presets as dynamic launcher shortcuts; each icon is the app's clock with the dial in its workspace colour on white (`ShortcutIconColor`, darkened so the white hand stays readable), or the app icon when the workspace has no colour. Refreshed whenever workspaces are saved, synced or loaded |
| UI | `ui/screens`, `ui/components`, `ui/theme` | Compose screens, dialogs, workspace colour theming. Settings is a list of pages (`ui/SettingsPage`): each page has its own route (`settings/<page>`) in the navigation graph, so the open page comes back after a rotation or a restart by Android. |

## System flow

### Start a timer

1. The user picks a workspace and types a description, or clicks a preset, a recent entry's ▶, a tray item or a launcher shortcut.
2. The client waits until the workspace's extra field definitions have loaded, and loads them again when that failed before. Still not loaded: nothing is started. Otherwise extra values from a preset would be silently dropped.
3. If a timer already runs, the user confirms **Stop & start new**.
4. `POST /pages` creates the entry. The description becomes the title (empty → the date in the chosen format), the date gets the start, the status is *running*, plus the relation and extra fields.
5. The start time is the exact current time. Rounding applies at stop: if the workspace rounds, both start and end are rounded to the nearest N minutes, and the duration is at least N minutes.
6. The active timer is persisted locally, ticking starts, the tray icon is tinted, and on Android the foreground service is started.

### While running

- Until the user is signed in and at least one workspace is set, the timer screen shows a full-screen "setup needed" state instead of the timer ("Connect to Notion", then "Add a workspace"), with a button to Settings. The rule is shared: `src/lib/setupStep.js` and `viewmodel/SetupStep.kt`.
- Description and extra field edits are written with `PATCH /pages/{id}` (description 800 ms after the last keystroke and on Enter or blur, extra fields 600 ms after the last change). An emptied description is only written on Enter/Done, Stop or (Windows) blur; the rule is shared: `src/lib/descriptionAutoSave.js` and `viewmodel/DescriptionAutoSave.kt`.
- Changing **Start time** rewrites the date, and the running time (on screen and, on Android, in the notification, whose Stop button then uses the new start) counts from the new start right away (`viewmodel/RunningClock.kt`). A start later than now is refused in both apps, with a message. Filling **End time** stops at that time.

### Stop

1. The required description and extra fields are checked. If the fields, or this entry's values, were never read, they are read first; when that fails the entry keeps running (`requiredFieldsKnown` in both apps). While one is empty the entry keeps running and a message says what to fill in. Every way of stopping asks the same rule: `stopBlockedReason` in `windows/src/store/useStore.js` (Stop, the tray, "Stop and start new") and `data/repository/StopRequirements.kt` (Stop, "Stop and start new", the notification). On Android the notification's **Stop** then opens the app on the running timer instead of stopping: `TimerForegroundService` reads the stored timer and workspace, and gives the button an activity intent while something is missing (a service started from a notification button may not open a screen on Android 12 and later). The app reads the entry from Notion again (the stored copy of a timer started on Windows has no extra fields), shows the message, or stops when nothing is missing after all.
2. Pending edits are flushed.
3. The entry is read again from Notion (`GET /pages/{id}`). A start in another minute than the one held locally was changed on another device or in Notion, and is the one the stop uses. When the read fails nothing is written and the stop counts as failed: the entry may have an end time from another device. The rule is shared: `src/lib/stopStart.js` and `data/repository/StopStart.kt`.
4. `PATCH /pages/{id}` sets the date `{start, end}` and the *done* status.
5. If the call fails, the timer is kept locally and the error is shown, so a timer is never lost offline. On Android the notification switches to a failed state and **Stop** can be retried.

**One writer.** Everything that writes an entry's start or end goes through one place per app: `writeStart` and `writeStop` in `useStore.js`, one after another in `inEntryOrder`, and `EntryWriter` (`data/repository`) on Android, shared by the timer screen, the list and the notification. The rules:

- A write is for the entry it was asked for at the click, never for "the timer on screen", which can be another one by the time the write's turn comes.
- One write at a time, in the order of the clicks. A write that has started is finished, also when the screen is gone.
- The entry is read first. Stopped elsewhere: left alone. Can't be read: nothing is written.
- A picked start that Notion doesn't have yet is kept per entry, so it survives a look at another timer.
- A timer leaves the screen in one way (`showIdle`, `clearStopped`): the whole form is emptied, so nothing of it ends up in the next entry.

New code that stops, moves or clears a timer uses these and does not write the date itself.

What is typed for a running entry is kept outside the screen too (Android: `DescriptionDraft` and the unsaved extra fields in the view model), so turning the phone or opening Settings doesn't lose it.

### 60-second refresh loop (both apps)

Every minute, when signed in with workspaces:

1. Query each workspace's database for pages with the *running* status, and the last 15 *done* entries.
2. If the local active timer is no longer running in Notion, clear it: "Timer was stopped on another device."
3. If the active page no longer exists, show the "Page not found" dialog.
4. Re-read the active page's properties so edits made in Notion appear locally.
5. Run a settings sync, unless it is turned off on this device.

Lists are merged by page id to avoid flicker. Timers stopped locally within the last minute are filtered out of the running list, because Notion's query can still return them briefly.

### Sign in with Notion

Notion's sign-in (OAuth) needs a client secret, which can't be kept inside an app people download.
A small Cloudflare Worker (`worker/`, at `https://timetracker.wim.to`) holds it. It stores
nothing: what it needs travels in a signed `state`. Setup: [notion-sign-in-setup.md](notion-sign-in-setup.md).
Requests: [api.md](api.md#5-sign-in-server).

```
 App                          Browser                   Sign-in server          Notion
  │ random verifier             │                           │                     │
  │── open /start?challenge ───►│──────────────────────────►│ signs state         │
  │                             │◄── redirect to consent ───│                     │
  │                             │── user picks pages, Allow ─────────────────────►│
  │                             │◄────────────── /callback?code&state ────────────│
  │◄── code + state ────────────│◄── to the app ────────────│ checks state        │
  │── POST /token code, state, verifier ───────────────────►│ sha256(verifier)    │
  │                             │                           │   = challenge? ────►│ code + secret
  │◄────────────────────────── access + refresh token ──────│◄────────────────────│
```

- **Back to the app.** Windows listens on a free port on `127.0.0.1` for one `/callback`
  (`electron/notionAuth.cjs`). Android receives the app link `timetrackerfornotion://auth` in
  `MainActivity` (the Dev build has `timetrackerfornotion-debug://`, so it never opens the
  released app).
- **The verifier** binds the code to the app that started the sign-in: another app that catches
  the link (or a page that calls the local port) can't swap the code without it. Android keeps the
  verifier in the encrypted preferences while the browser is open, in case Android ends the app.
- **Renewal.** When Notion answers 401, the token is renewed once through `/refresh` and the call
  is retried; requests failing at the same time share one renewal. If Notion refuses the refresh
  token, the app is signed out and says *Your Notion sign-in has expired*. If the server or the
  network has trouble, the sign-in is kept and only that call fails.
- **Choose pages** signs in again: Notion's consent page is where the shared pages are picked.
- **One account's settings stay out of another's (Windows).** Workspaces, the running timer and
  the sync times belong to the Notion account that made them: the Notion user in one Notion
  workspace, the same pair the sync server files settings under. The settings file records it
  (`dataAccount`, `electron/accountData.cjs`). Signing out keeps everything, so the same account
  picks up where it left off. Before a new sign-in is saved, the app asks Notion whose it is
  (`GET /v1/users/me`); if it is another account, the previous account's workspaces and sync
  times are set aside in the settings file (`otherAccountsData`, by account), the running timer
  is forgotten on this PC (Notion still has it), and the new account gets what was set aside
  for it earlier, or starts empty, all in one write of the file. The previous sign-in is removed
  just before that, and the new one saved just after: if the app is ended in between, nobody is
  signed in, never one account next to the other's settings (Android does the same). Dialogs that were open for the
  previous account close. Its first sync then takes its own settings from the server
  and uploads nothing of the previous account. The store drops everything it held of the
  previous account at once (`switchedAccount` in `useStore.js`) and ignores answers to requests
  that were still under way. Theme, language, formats and the two entry actions are synced, so they
  go along with the account; an account that is new on this PC starts with the ones in use. Window
  options are the PC's and stay.
  If Notion can't be asked, the sign-in fails and can be tried again. An install from before
  this existed records the account at the first start with a sign-in.
- **A request belongs to its sign-in (Windows).** A call that is still under way when the user
  signs out or signs in again is never retried with the newer sign-in's token
  (`notionAuth.cjs`): it ends as "not signed in".
- **Late changes stay with their account (Windows).** The page gets a number with its settings that
  says which account they are from, and sends it back with every change (`accountData.cjs`,
  `isCurrent`). A change made just before another account signed in is dropped instead of being
  stored or synced as the new account's.
- **Late answers stay with their account (Android).** Everything the timer screen does for an
  account runs in one scope that ends at sign-out or an account switch, and settings sync pauses
  while the switch replaces the data on the phone.
- **Upgrade.** An API key saved by an older version is deleted on start; the user signs in once.
  Workspaces and presets are kept.

### Settings sync

Workspaces, presets and display preferences sync between devices through the worker
(`worker/src/sync.js`, `GET`/`PUT`/`DELETE /settings`). The app sends its Notion token; the worker
asks Notion who it belongs to and keeps one copy per Notion workspace and user, in a Durable
Object per user (so two devices writing at once are handled one after the other). It is on by
default; **Settings › Sync** turns it off per device, and **Delete synced settings** removes the
server copy and turns it off on that device.

Every sync (at start, after signing in, every 60 seconds, after a settings change) fetches the
server copy and applies one rule, shared by `src/lib/syncDecision.js` and `SyncDecision.kt`:

- **Only the server changed:** take its settings (workspaces, theme, locale, date and time format,
  link and archive toggles). A device that never synced and has no workspaces always does this.
- **Only this device changed** (`settingsUpdatedAt ≠ lastSyncedUpdatedAt`): push.
- **Server empty:** push this device's settings, unless it has none at all.
- **Both changed:** merge the two, keep the result here and push it (`mergeSettings` in
  `syncDecision.js`, `SyncMerge.kt`). Each device keeps a copy of the settings as they were when it
  was last in step with the server (`syncedSettings`, Android `synced_settings`), so the merge
  knows who changed what: a change made on one side is kept, and only what both sides changed goes
  to the newer one. Workspaces and presets are compared one by one. Something deleted on one side
  stays deleted unless the other side changed it meanwhile. The two apps write the same preset
  values and empty fields differently; that is not taken for a change. A device that was in step
  but has no such copy yet (updated from 1.12) keeps one at its next sync.

A push says which server copy it was made on (`base`). If another device was faster, the server
refuses with its own copy (409) and the app merges and tries again, at most four rounds per sync.

Details both apps share:
- A workspace's name, color, rounding and "description required" are merged one by one; its database,
  property names and extra fields go together. A new order is kept from the side that really moved
  something; adding or deleting an item is not a new order.
- What is uploaded is kept (`sentSettings`, Android `sent_settings`) until its answer is in. When the
  answer got lost, the next sync sees that the server has it. What the server still has exactly as it
  was sent is not another device's change, so something deleted here since doesn't come back.
- A server copy with an older date than the one this device was in step with is another copy: it was
  deleted, and a device that had been away put its own there. The two are merged without a common
  copy, so nothing on this device is removed.
Versions up to 1.12 don't send `base`; for them the newest push still wins. A change is always dated
later than what it was made on, also on a device whose clock runs behind. A push on the current
copy is taken whatever the device's clock says: if its date is too far ahead or not later than the
stored one, the server dates it, and the app goes on with the date in the answer. A change and its
date are saved in one write, so a change can't look synced when the app ends in between. Deleting
the synced settings waits for a sync that is under way and holds off new ones. The Notion sign-in
and device-only settings (always on top, start with Windows, Android dynamic colour, sync on/off)
are never synced. The Notion sync page of earlier versions is no longer read; its settings
(`syncPageId`, …) are deleted on start.

### Timer notifications from Windows on the phone

While settings sync is on, a timer started, edited or stopped on Windows shows, updates or removes
the running-timer notification on the phones signed in to the same Notion user, through Firebase
Cloud Messaging (requests and message: [api.md](api.md#5-sign-in-server)).

```
 Windows (store:set activeTimer)       Sign-in server                Firebase        Phone
  │── POST /timer {active|stopped} ──►│ who? (Notion)                  │               │
  │                                   │── per registered phone ──────►│── data msg ──►│ TimerPushService
  │                                   │   (Google access token from   │               │  RemoteTimer.decide
  │                                   │    FCM_SERVICE_ACCOUNT)       │               │  → notification
```

- **Windows** (`electron/timerPush.cjs`): every save of `activeTimer` goes through `store:set`;
  `timerChange` turns the old and new value into *active* (start, new start time, description,
  project, switching timers) or *stopped*, and sends it in order, fire and forget.
  Push messages can arrive out of order on the phone, so a timer started right after a stop names
  the stopped one as the timer it replaces (`previousPageId`), and stops go at high priority like
  starts (a dozing phone holds normal-priority messages back).
- **Phone registration** (`PushRegistrar`): signed in with sync on → Firebase is asked for a push
  token (auto-init is off, so none exists before) and `PUT /devices`; sync off or sign-out →
  `DELETE /devices` and the token is deleted. At every app start and after each sign-in.
- **Phone** (`TimerPushService`, `RemoteTimer`): follows the other device's timer while it has
  none of its own or was already showing that one (or the one Windows switched away from or stopped just before); a timer
  started on the phone is never replaced. *Active* stores it as the active timer and starts the
  notification service; *stopped* clears it and removes the notification without writing to
  Notion. Stopping it from the phone's notification works as for its own timers (same workspace
  properties). An open timer screen follows through a broadcast; one opened later reads the stored
  timer.
- **Not guaranteed**: needs Google Play services, and a phone that was off or force-stopped
  catches up through the normal refresh when the app opens.

### Saving the running entry

Both apps send Notion only the fields that changed, one write at a time, so an edit made in Notion or
on another device to a different field stays. Every way of stopping first saves what was typed and
not saved yet; if that fails, the entry keeps running. When Notion refuses a property
for good (it was renamed or removed there), the changed properties are written one by one so the
others are kept, a refused field goes back to its old value, the field list is read again, and Stop
goes on. Picking another running timer sends what was typed for the current one first. Creating an entry is not
repeated after a server error: Notion may already have made it.

## Patterns used

- **Thin client, small backend.** Each user's own sign-in talks to their own workspace; the worker only swaps codes, renews tokens and keeps the synced settings.
- **Process isolation (Windows).** `contextIsolation: true`, `nodeIntegration: false`, navigation and `window.open` blocked, strict CSP in production, UI served from `app://bundle/`, every IPC message checked to come from the app's page, Electron fuses on. Notion requests (and so the token) stay in the main process; the renderer only learns whether it is signed in and to which workspace.
- **Single store / MVVM.** Zustand on Windows and ViewModel + `StateFlow` on Android hold all logic; views are declarative.
- **Repository + cache (Android).** `NotionRepository` hides the token and caches slow-changing metadata.
- **Optimistic local state with Notion reconciliation.** UI updates immediately; the refresh loop corrects it from Notion.
- **A stop never replaces an end time.** Before a stop or a new start time is written, both apps read the entry again. If it has an end time and no longer the running status, it was stopped elsewhere and is left as it is. If it can't be read, nothing is written and the user can try again. A start time Notion doesn't have yet is the one a stop writes. Starts and stops are written in turn ("One writer" above).
- **Schema migrations on read.** Older stored shapes (property maps, active timer, untitled presets) are migrated when loaded instead of with versioned migrations.

## Data storage

| Data | Windows | Android |
|---|---|---|
| Notion sign-in (tokens, workspace name) | electron-store, encrypted with `safeStorage` (Windows DPAPI, tied to the Windows user) | EncryptedSharedPreferences (AES-256). Falls back to recreating it, then to plain prefs if the keystore fails. Never backed up. |
| Workspaces, presets, active timer, preferences | electron-store `config.json` | DataStore `notion_settings` (JSON strings for structured values). Backed up. |
| Which Notion account the workspaces belong to, and the settings of accounts used earlier on this device | electron-store `dataAccount`, `otherAccountsData` (never sent anywhere, not readable or writable by the UI) | DataStore `account_owner`, `other_accounts`. Backed up. |
| Time entries | Notion | Notion |
| Shared settings | Sync server (`worker/`), one copy per Notion user | same |
| Push token for timer notifications | none | Firebase's own files; which token the server has in SharedPreferences `push_device`. Never backed up. On the server: the token per Notion user (`devices`). |
| Sync on or off | electron-store `syncEnabled` | DataStore `sync_enabled` |

**Android backup.** Android's own backup (to the Google account) and phone-to-phone transfer copy
only `notion_settings`, so workspaces, presets and preferences come back on a new phone; you only
sign in with Notion again. The rules are an allow list (`res/xml/data_extraction_rules.xml` for
Android 12+, `res/xml/backup_rules.xml` for Android 8-11, guarded by `BackupRulesTest`), so a file
added later is never backed up by accident. The Notion sign-in is left out: it is secret, and it is
encrypted with an Android Keystore key that can't be moved to another phone. File names are in
`data/repository/DataFiles.kt`. Windows has no automatic backup.

**One account's data never reaches another (Android).** Workspaces, presets, the active timer, the
last used workspace and the sync timestamps belong to the Notion account that made them. Its
workspace ID and user ID (asked from Notion's `/users/me` right after sign-in, the same pair the
sync server files settings under) are stored with them in `notion_settings` as `account_owner`.
When a sign-in finishes, `AccountSwitch` compares the new account with that owner before the
sign-in is stored: the same account keeps everything (signing in again after signing out, after
an expired sign-in, or on a new phone with restored settings). For a different one the previous
account's data, with its theme, language and formats, is set aside in `other_accounts`, and what
the new account had on this phone before comes back, in one write (`OtherAccounts`, the same as
`otherAccountsData` on Windows). An account whose user isn't known is not set aside and gets
nothing back, because it could be a colleague in the same workspace. The running timer (Notion
still has it), its notification and cached Notion data go, and the timer screen forgets what it
held. The sync switch and dynamic color are the phone's. Signing out alone removes nothing. If Notion can't say which user signed in, only the workspace is compared,
so settings are never thrown away on a guess. A phone that was signed in before this existed
records its current sign-in as the owner at the next start. An expired sign-in also drops the
phone's push address, so the previous account's timers stop arriving.
