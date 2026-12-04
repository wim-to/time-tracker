# Inventory

## Screens / routes
- **Windows** (`windows/src/views`): Timer (idle form, running view, running/recent lists, dialogs: already running, delete, deleted page, end before start), Settings hub with pages `notion`, `workspaces`, `entryActions`, `appearance`, `sync` (`settingsPages.js`). Tray menu (open, stop, up to 10 presets, quit). Window is `app://bundle/index.html`; dev build can load the Vite server only when not packaged.
- **Android** (`MainActivity.kt` NavHost): `timer`, `settings`, `settings/{page}` with pages Notion, Sync, Workspaces, NotionActions, Appearance, Language. Launcher shortcuts (presets). Foreground notification with Stop. Deep link `timetrackerfornotion[-debug]://auth`.

## Worker endpoints (`worker/src/index.js`) and guard
| Endpoint | Guard |
|---|---|
| `GET /start` | none; validates platform, challenge (43 base64url chars), port 1024-65535 (windows only); signs state (HMAC, 15 min) |
| `GET /callback` | signed, unexpired `state`; redirects to `127.0.0.1:<port>` (windows) or shows page with `timetrackerfornotion[-debug]://auth` link |
| `POST /token` | signed `state` + PKCE `sha256(verifier) == state.c`; Notion code is single use |
| `POST /refresh` | none beyond possession of a Notion refresh token (passed to Notion with the client secret) |
| `GET/PUT/DELETE /settings` | Bearer Notion token -> `GET /v1/users/me` -> key `workspace_id:user_id` (bot owner must be a user); 5 min in-memory identity cache keyed by sha256(token); body limit 256 KiB (checked after reading) |
| `PUT/DELETE /devices` | same identity; stores FCM token under that user's Durable Object (max 10) |
| `POST /timer` | same identity; message built from validated fields; sent to that user's devices only |
| anything else | 404 |

## Stored data
- Worker: Durable Object `SettingsStore` (SQLite-backed), one per `workspace_id:user_id`: key `settings` (the synced payload), key `devices` (`[{token, platform, registeredAt}]`). Reachable only through the worker binding. No KV/D1/R2. Access tokens never stored.
- Windows (`%APPDATA%\Time Tracker[ Dev]\config.json`, electron-store, obfuscated with a fixed key): workspaces, presets, `activeTimer`, preferences, `dataAccount`, `otherAccountsData`, `settingsUpdatedAt`, `lastSyncedUpdatedAt`, `syncEnabled`; sign-in in `notionAuthEncrypted` (safeStorage/DPAPI) or plain `notionAuth` fallback. UI can read all but sign-in and account fields (`store:get` filters), write all but those (`store:set` refuses, also dotted keys).
- Android: DataStore `notion_settings` (workspaces, active timer, preferences, sync times, `account_owner`; backed up); EncryptedSharedPreferences `NotionTimeTracker_encrypted_prefs` (tokens, workspace id/name, pending PKCE verifier; not backed up; plain fallback file `NotionTimeTracker_plain_fallback_prefs`); SharedPreferences `push_device` (registered FCM token; not backed up); Firebase's own files.

## Windows IPC (`main.cjs`, all through `handle()`/`on()` with `isTrustedSender`)
`store:get`, `store:set`, `auth:get|signIn|cancelSignIn|signOut`, `notion:searchDatabases|getDatabaseSchema|fetchDatabasePages|listUsers|create|stop|fetchRunningTimers|fetchRecentEntries|deletePage|updatePage|getPageProperties`, `sync:get|put|delete`, `shell:openExternal` (http/https only), `window:alwaysOnTop|startWithWindows|setTheme`, `timer:state`, `settings:changed`, `update:ready|install`. Ids validated by `ipcValidation.cjs`; `notion:updatePage` and `store:set` take free-form objects.

## Android components
Exported: `MainActivity` (launcher + `VIEW` on `${authScheme}://auth`; also reads preset extras). Not exported: `TimerPushService` (Firebase MESSAGING_EVENT, protected by Firebase), `TimerForegroundService`. PendingIntents are `FLAG_IMMUTABLE`. No WebView, no FileProvider, no content provider. Backup: allow-list of the settings DataStore only. Permissions: INTERNET, FOREGROUND_SERVICE, FOREGROUND_SERVICE_SPECIAL_USE, POST_NOTIFICATIONS (+ Firebase's).

## Environment variables / secrets read
- Worker: `NOTION_CLIENT_ID` (var), `NOTION_CLIENT_SECRET`, `STATE_SECRET`, `FCM_SERVICE_ACCOUNT` (JSON secret), binding `SETTINGS`.
- Windows: `NOTION_API_BASE_URL`, `VITE_DEV_SERVER_URL` (only honoured when not packaged, `devSettings.cjs`).
- Android build: `-PsimklClientId` not used here; signing from `keystore.properties`/CI secrets.

## Outbound request hosts
- Windows main process: `api.notion.com`, `timetracker.wim.to` (auth, `/settings`, `/timer`), GitHub Releases (electron-updater, packaged real app only), `127.0.0.1` listener inbound for sign-in. Renderer: none (CSP `default-src 'self'`).
- Android: `api.notion.com`, `timetracker.wim.to` (`/token`, `/refresh`, `/settings`, `/devices`), Firebase Cloud Messaging (Google).
- Worker: `api.notion.com` (`/v1/oauth/token`, `/v1/users/me`), `oauth2.googleapis.com` (or `token_uri` from the secret), `fcm.googleapis.com`.
