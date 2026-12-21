# Rules for Claude Code sessions in this repository

Time Tracker (published in stores as "Time Tracker for Notion"): a Windows desktop app (Electron, `windows/`), an Android app
(`android/`) and the "Sign in with Notion" Cloudflare Worker (`worker/`) in one repository,
built from the same rules as the `windows-electron-app` and `android-app` templates (private repositories). The owner is **not a developer
and does not review code**. CI, tests, lint and these rules are the safety net. Follow them every
time.

## Workflow

1. **One focused change per branch and pull request.** Start a new branch from an up-to-date
   `main` (`git fetch origin main && git checkout -b <branch> origin/main`). Never reuse an old
   or merged branch for a new change.
2. **Before finishing, run and fix everything** for the app(s) you touched:
   ```
   cd windows && npm ci && npm run check          # lint, unit tests, UI build (Node.js version in windows/.nvmrc)
   cd android && ./gradlew testDebugUnitTest lintDebug
   ```
   CI builds the debug and release APKs on every push, so don't build them here unless a step below asks for it.
   If you touched `android/scripts/` or the workflows, also run
   `cd android && python3 -m unittest discover -s scripts/tests`.
   If you touched `worker/`, run `cd worker && npm test`.
   Then push and make sure **all** CI jobs on the pull request are green ("Windows checks",
   "Windows build", "Android", "Worker"). On a `claude/` branch they skip lint and the
   tests, so **the runs above are the only test and lint runs before the merge**; they run again on `main` afterwards. A newer merge cancels the older run on `main`, so merges
   don't need to wait for each other. Only CI can build and install the Windows installer; a Linux
   session cannot.
   **Android emulator tests** (the Android app on an emulator, `docs/testing.md`) run only when started.
   Start them on the branch (`gh api -X POST repos/{owner}/{repo}/actions/workflows/emulator.yml/dispatches -f ref=<branch>`)
   only when the owner asks, or when a change to the Android app can't be trusted without a device:
   gestures, rotation or lifecycle, a bug that passed unit tests and still failed on the phone.
   Then add a check for it to the "App flows" in `android/scripts/emulator-flows.sh` and make sure
   the run is green.
3. **Write the pull request description in plain language** (fill in
   `.github/pull_request_template.md`): what changed and why, in words a non-developer
   understands, and **exactly what to click on the PC / tap on the phone to test it**, step by
   step, with what they should see. The owner tests with the files from the pull request's CI
   run (Checks → CI → Artifacts): the Dev installer installs as "Time Tracker Dev",
   the debug APK as "Time Tracker Dev", each next to the real app with its own settings.
4. **Testing on the phone or PC does not block merging.** The owner doesn't review code, so green CI is
   what a pull request needs to be merged. The owner tries the change afterwards with the test steps
   from the description (the debug APK or Dev installer stays on the pull request's CI run, and every push to
   `main` builds a new one) and always before a release. A problem found then is fixed in a new
   pull request.
5. **Screenshots** (the Windows app on Windows, a picture of every step, `docs/testing.md`) run only
   when started. Start them on the branch
   (`gh api -X POST repos/{owner}/{repo}/actions/workflows/screenshots.yml/dispatches -f ref=<branch>`)
   only when the owner asks, or when a change to the Windows UI needs to be seen. Then add a step
   for every fix a person can see to `windows/scripts/screenshots.mjs` and make sure the run is green.

## Never do these without asking first (and saying why)

- Delete, skip (`.skip`, `.only`, `@Ignore`), or weaken tests, lint rules, CI steps or workflows
  to make something pass. No `// eslint-disable`, lint baseline or disabled lint check: fix the
  cause. **Never remove the release workflow or the installer smoke test.**
- Weaken the Windows security setup: `contextIsolation`, `sandbox`, `nodeIntegration: false`, the
  Content Security Policy (`windows/vite.config.js`), navigation/permission blocking and the
  `isTrustedSender` IPC check in `windows/electron/main.cjs`, or the Electron fuses in
  `windows/package.json`.
- Add network access beyond the Notion API (`api.notion.com`), the sign-in server
  (`timetracker.wim.to`, `worker/`) and Firebase Cloud Messaging for timer notifications only
  (Android app and worker, see `docs/decisions.md`), telemetry, analytics, crash
  reporting or ads, or Android permissions beyond the ones in `PRIVACY.md`.
- Add dependencies (npm packages, libraries or Gradle plugins). Prefer what is already there.
  If one is needed, say why and check it is widely used and maintained.
- Change `appId`/`name` in `windows/package.json` or `appId` in `android/app/build.gradle.kts`.
  Both apps are released: Windows would install a second app, phones would refuse to update.
- Change how the Notion sign-in is stored (Windows `safeStorage`, Android `EncryptedSharedPreferences`)
  or the format of the synced settings payload (both apps read it; `docs/api.md`).
- Make the worker (`worker/`) store anything beyond the synced settings, or change its addresses:
  both apps and the redirect URL in Notion's connection settings use them.
- Run anything with administrator rights, or make the installer per-machine.

## Never commit

Secrets, keystores (`*.jks`, `*.keystore`), `keystore.properties`, certificates (`*.pfx`),
passwords, Notion API keys or `.env` files.

## Code rules

- **Windows** (`windows/`): React + Vite UI in `src/`, Electron main process and preload in
  `electron/`. The UI reaches the system only through `window.notionAPI` (`electron/preload.cjs`);
  every IPC handler goes through `handle()` (sender check) and validates its input. Logic lives in
  plain modules (`src/lib/`, `electron/*.cjs` without Electron imports) with `*.test.js(x)` /
  `*.test.cjs` next to them (`node --test`).
- **Android** (`android/`): Kotlin + Jetpack Compose + Material 3, single `app` module, ViewModels
  in `viewmodel/`, Notion calls only in `data/api/`. Logic in plain Kotlin classes without Android
  types so it runs on the JVM.
- **Every logic change gets new or updated unit tests**, in the app it touches.
- **Android stored data and backup:** settings go in the DataStore `notion_settings` (Android backs
  it up); the Notion sign-in and device-only state go in another file (never backed up). See
  `docs/architecture.md`, "Data storage".
- **All user-visible text is translated.** Windows: `windows/src/locales/` (every language file).
  Android: `values/strings.xml` and **every** `values-xx/strings.xml`. Never hard-code text.
  In Compose, read strings with `stringResource` or `LocalResources`, not `LocalContext` (lint fails).
- A feature both apps have must behave the same in both (see `docs/architecture.md`).
- Store Windows user data in `app.getPath('userData')`, never next to the app.
- Versions are automatic (git tags / release workflow). Don't edit `version` in
  `windows/package.json` or `versionName`/`versionCode` in Gradle.

## Keep docs in sync

- Behaviour change → update `docs/` and, if it touches data, files or the network, `PRIVACY.md`.
- Notable decision (new dependency, architecture choice, Windows/Android version support, …) → add
  a dated entry to `docs/decisions.md`.
- Structure: `docs/structure.md`. Design and flow: `docs/architecture.md`. What is tested and how:
  `docs/testing.md`. Look and feel: follow Material 3 (the `material-design-3-ui` skill) and this
  app's own choices in `docs/design.md`.

## Shared wording
Shared settings and actions use the same words in every app and language (strings are kept in
English, Dutch, German, French, Spanish and Italian).

| Meaning | en | nl | de | fr | es | it |
| --- | --- | --- | --- | --- | --- | --- |
| Theme: follow the device | System | Systeem | System | Système | Sistema | Sistema |
| Theme: light / dark | Light / Dark | Licht / Donker | Hell / Dunkel | Clair / Sombre | Claro / Oscuro | Chiaro / Scuro |
| Settings section | Appearance | Weergave | Darstellung | Apparence | Apariencia | Aspetto |
| Wallpaper colours | Dynamic color | Dynamische kleuren | Dynamische Farben | Couleurs dynamiques | Color dinámico | Colori dinamici |
| Back | Back | Terug | Zurück | Retour | Atrás | Indietro |
| Cancel / Save | Cancel / Save | Annuleren / Opslaan | Abbrechen / Speichern | Annuler / Enregistrer | Cancelar / Guardar | Annulla / Salva |
| Clear | Clear | Wissen | Löschen | Effacer | Borrar | Cancella |
| Retry | Retry | Opnieuw proberen | Wiederholen | Réessayer | Reintentar | Riprova |
| Dynamic color, supporting text | Use colors from your wallpaper | Kleuren van je achtergrond gebruiken | Farben deines Hintergrundbilds verwenden | Utiliser les couleurs du fond d’écran | Usar los colores del fondo de pantalla | Usa i colori dello sfondo |
| Go to settings | Open settings | Naar instellingen | Zu den Einstellungen | Ouvrir les paramètres | Abrir ajustes | Apri impostazioni |
| Setup needed (Notion apps) | Connect to Notion | Verbind met Notion | Mit Notion verbinden | Connexion à Notion | Conéctate a Notion | Collegati a Notion |
| Close a dialog that only shows something | Close | Sluiten | Schließen | Fermer | Cerrar | Chiudi |
| Finish an editing mode | Done | Klaar | Fertig | OK | Listo | Fine |
| Leave an account | Sign out | Uitloggen | Abmelden | Se déconnecter | Cerrar sesión | Esci |
| Screen reader: reorder handle | Reorder | Volgorde wijzigen | Neu anordnen | Réorganiser | Reordenar | Riordina |
| Screen reader: move a row | Move up / Move down | Omhoog / Omlaag | Nach oben / Nach unten | Monter / Descendre | Subir / Bajar | Sposta su / Sposta giù |

- Prefer the shortest clear wording ("System", not "Follow device (Auto)").
- American spelling in English ("color").
- Address the user informally in Dutch, German, Spanish and Italian (je, du, tú, tu) and with
  "vous" in French.
- Labels and buttons in sentence case.
- Help text only says what the screen doesn't: a consequence ("Your SIMKL lists stay as they
  are"), where data goes, or a term people may not know. It never restates a label ("Hide
  specials" needs no "Leave out special episodes"), describes a standard control (drag handles,
  switches, tapping a row) or explains why the app was built this way. One sentence where
  possible; longer setup steps go in an `ExpandableSetting` or the user guide.
- **Subtext under settings rows** (this app's rule, from the Android settings guidelines):
  1. A row that holds a value (choice, text, time) shows the current value.
  2. A row that opens another settings page shows that page's current state when it has one
     ("On", "2 of 2 shown", "Signed in to Acme", "English"). No single state: no subtext. Never a
     list of what is inside the page, never a description of it.
  3. A switch or action row gets subtext only for a consequence, where data goes, or a term people
     may not know: one short sentence. It never restates the label or says what tapping does.
  4. A longer explanation goes in footer text below the group or on the page the row opens, never
     under the row. Warning and error lines, disabled-state status and the shared Dynamic color
     line stay as they are.
- Buttons name the action as briefly as the language allows; drop "mark as", "markeren als",
  "als … markieren" and the like when the screen already makes it clear ("Gezien", not
  "Markeren als gezien").

## Decisions stay in this repository
A choice made for this app (a look, a component, a rule) applies to this app only.
- Never copy it into the template (`wim-to/android-app`) or another app's repository, and
  never write it down as a rule for "all apps" or "every app", unless the owner asks for exactly
  that in their own words.
- When a change looks useful for other apps, say so in the pull request description and let the
  owner decide.
- In the template itself, change only what the owner asks for. Apps made from the template
  later get it; existing apps don't, unless the owner asks.

## Releasing (only when the owner asks)

Actions → Release → Run workflow on `main` → choose `patch`, `minor` or `major`. One release
holds both the Windows installer and the Android APK. See `docs/installation.md`.

Start it only once CI on the newest commit of `main` is green: the release checks that once and
stops within a minute (it doesn't wait) while CI is still running.