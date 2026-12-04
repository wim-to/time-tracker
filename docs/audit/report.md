Full audit of Time Tracker, 2026-12-04. Areas: functional bugs, visual bugs, architecture, account and data security.

# Counts

| Severity | Found | Fixed | Open or proposal |
| --- | --- | --- | --- |
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 5 | 3 | 2 |
| Low | 12 | 1 | 11 |

# Findings

Details of each finding (what happens, how it is reached, evidence) are in `docs/audit/findings.md`.

| Id | Title | Severity | Evidence | Status | Note |
| --- | --- | --- | --- | --- | --- |
| TT-1 | Account switch leaves the previous account's phone registration on the server; its Windows timers keep being pushed to the phone | Medium | CONFIRMED (code) | **FIXED** | test added |
| TT-2 | Phones signed in before #186 record the owner without a user id; another user of the same Notion workspace keeps and uploads the first user's workspaces | Medium | CONFIRMED (code) | **FIXED** | test added |
| TT-3 | Android ignores "Description required" and required fields when stopping from the notification and with Stop and start new | Medium | CONFIRMED (code) | **PROPOSAL** | Changes what the notification buttons do; see proposals |
| TT-4 | A start time changed on another device or in Notion is overwritten when the timer is stopped here | Medium | CONFIRMED (code) | **PROPOSAL** | Needs an extra read before Stop on both apps; see proposals |
| TT-5 | No upper bound on `updatedAt`: one device with a wrong clock blocks all later settings edits | Medium | CONFIRMED (test) | **FIXED** | test added |
| TT-6 | Android start-time "yesterday" shifts by 24 h, an hour off on clock-change days (Windows uses calendar days) | Low | CONFIRMED (code) | **OPEN** | Low: not fixed in this audit |
| TT-7 | Android reads and writes HH:MM of the running timer in the start entry's own UTC offset, not the device's zone | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-8 | Settings payload accepts non-object workspace entries; a Windows pull then throws on every sync | Low | CONFIRMED (test + code) | **FIXED** | test added |
| TT-9 | Body is read in full before the token is checked against Notion; unauthenticated callers cost a Notion call each | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-10 | Update guard compares the package name, but `app.getName()` is the product name, so the Dev build runs the updater | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-11 | Foreground service restarted by the system with no intent shows nothing; sign-out leaves the timer notification | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-12 | `POST /pages` is retried on 429/5xx, which can create a second running entry | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-13 | Any app or web page can open `timetrackerfornotion://auth?error=x` and wipe the pending sign-in | Low | CONFIRMED (code) | **OPEN** | Low: not fixed in this audit |
| TT-14 | The first request to the local sign-in listener ends the sign-in, whoever sends it | Low | CONFIRMED (code) | **OPEN** | Low: not fixed in this audit |
| TT-15 | Windows adopting a timer that started on the phone pushes an `active` event with empty project and fallback description back to that phone | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |
| TT-16 | Running entries with an unreadable start show on Windows but are dropped on Android | Low | CONFIRMED (code) | **OPEN** | Low: not fixed in this audit |
| TT-17 | Install from before #185 that never managed to record its account (offline) adopts the previous settings for the next account | Low | SUSPECTED | **OPEN** | Low: not fixed in this audit |

# Proposals

- **TT-3, Stop in the Android notification skips the required description and fields.** Windows refuses to stop without them. Proposed: the notification's Stop opens the app on the stop sheet when something required is missing. A behaviour change you would notice, so not made here.
- **TT-4, a start time changed on another device or in Notion is overwritten on Stop.** Both apps write the start they remember. Proposed: re-read the entry's start just before stopping (one more Notion request per stop), in both apps.

# Visual pass

Windows (17 screenshots from the Screenshots workflow on `main`) and Android (45 emulator screenshots on `main`).

| id | what | severity | status |
| --- | --- | --- | --- |
| TV-1 | Windows screenshots in dark theme were white with white text. Not an app bug: Windows paints Mica behind the transparent page and a screenshot holds the page alone. The screenshot tool now fills that part with the colour Windows uses without Mica. | Medium | FIXED (tool) |
| T1 | Android: right after choosing Dutch, two screenshots still show English before the screen redraws. Probably timing of the capture. | Low | SUSPECTED, OPEN |

Looked at and fine on Android: light, dark, landscape, largest text, the Add workspace form with the keyboard open. Not judged: every signed-in screen (timer, entries, presets), on both platforms.

# Verified sound

- Worker auth: `state` is HMAC-SHA256 signed with expiry (15 min), compared by `crypto.subtle.verify`; PKCE check on `/token`; `/callback` redirect target is fixed (loopback with validated port 1024-65535, or fixed app schemes); the HTML page escapes every reflected value and has a strict CSP; no open redirect; `redirect_uri` derived from request origin (custom domains only, `workers_dev = false`).
- Worker data isolation: every `/settings`, `/devices`, `/timer` request is filed under the key from Notion's answer for that token (`workspace_id:user_id`), never from client input; no id parameter exists, so there is no IDOR; DO is reachable only through the binding; tokens are not stored or logged; error bodies carry only fixed codes. `DELETE /settings` also clears devices, as documented.
- Push: only fields are copied into the FCM message, strings capped at 500; unknown/`UNREGISTERED` tokens are pruned; max 10 devices per user; `ttl` 600 s.
- Electron: `contextIsolation`, `sandbox`, no node integration; navigation, `window.open`, `webview` and permissions blocked; every IPC through `handle()`/`on()` with sender URL check; ids validated; protected settings fields (sign-in, account data) refused including dotted keys; `app://bundle` resolver checked with `path.win32` against `..`, `%5C`, drive letters and UNC forms (stays inside `dist`); CSP in production build; fuses set; dev-only environment variables ignored when packaged; `shell:openExternal` limited to http(s); no `innerHTML`/`dangerouslySetInnerHTML`/`eval` in `src`.
- Windows sign-in storage: DPAPI via safeStorage, token never sent to the renderer; request/generation tracking prevents a retry under another account.
- Android: only `MainActivity` exported; immutable PendingIntents; no WebView/FileProvider; backup is an allow-list of the settings DataStore only (tokens, push token, pending verifier are outside); `AccountSwitch` clears data, shortcuts, notification and caches for a known different user.
- Dependencies: Windows production audit 0 vulnerabilities; worker has none.
- Strings: all locale key sets identical (Windows 6 x 183, Android 5 locales); hard-coded text only `#RRGGBB` and quote marks.
- Timer maths: elapsed time uses wall-clock difference, so sleep/hibernate and zone changes do not drift; offsets are written with the date's own offset (DST correct on both sides); Windows start-yesterday uses calendar days.

# Residual risks

Android unit tests and lint were not run here (CI runs them). The Dev build's updater guard (TT-10), the installer and the Firebase key's restrictions could not be checked.

# Gates, baseline and final

| Gate | Baseline | Final |
| --- | --- | --- |
| Worker `npm test` | 35 pass | 36 pass |
| Windows `npm test` | 203 pass | 203 pass (untouched) |
| Android tests and lint | green on main (CI) | CI on this pull request |
