# Scope (audit, find phase, 2026-12-04)

## In scope
- Source in `windows/` (Electron main, preload, React UI, locales), `android/` (Kotlin/Compose app, manifest, backup rules, strings) and `worker/` (Cloudflare Worker source and tests).
- Local runs only: `worker npm test`, `windows npm ci --ignore-scripts && npm test && npm audit`, small node scripts in /tmp (one worker repro copied to `docs/audit/repro-worker-updatedat.test.mjs`, one `bundlePath` check with `path.win32`).
- Test data only: fake storage maps, fake fetch.

## Out of scope (named, never contacted)
- Hosts: `timetracker.wim.to`, `timetracker-signin.wim.to` (worker custom domains, `worker/wrangler.toml`), `api.notion.com`, `oauth2.googleapis.com`, `fcm.googleapis.com`, `www.googleapis.com` (FCM scope string only), `github.com` / `*.githubusercontent.com` (Windows auto-update and releases).
- Cloudflare: Worker `time-tracker-for-notion` (Workers Builds from this repo), the `SETTINGS` Durable Object namespace (`SettingsStore`), secrets `NOTION_CLIENT_SECRET`, `STATE_SECRET`, `FCM_SERVICE_ACCOUNT` (set in dashboard, values not seen).
- Notion public connection, client id `40ad872b-594c-81b9-a29f-0037f4947fb3` (public by design, in `wrangler.toml`); redirect URLs registered in Notion.
- Firebase project `time-tracker-45415` (project number 407989619575), Android app ids `to.wim.timetracker` and `to.wim.timetracker.debug`; the Firebase Web API key committed in `android/app/google-services.json` (its HTTP/app restrictions in Google Cloud could not be checked).
- Store listings (Google Play entry, Windows installer download), GitHub Actions secrets (`ANDROID_KEYSTORE_*`, `ANDROID_KEY_*`), the signing keystore.
- Gradle / Android builds (not run), Electron runtime (not installed: `--ignore-scripts`, no window, no installer).
