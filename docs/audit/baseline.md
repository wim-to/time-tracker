# Baseline

- CI on `main` (14e2acc): green, as checked by the lead.
- `worker`: `npm test` -> 35 tests, 35 pass, 0 fail (no dependencies, no lockfile, so no `npm audit`).
- `windows`: `npm ci --ignore-scripts` (14 s, Node v22.23.5 locally while `.nvmrc` says 24; deprecation warnings for glob 7, lodash.isequal, boolean) then `npm test` -> 203 tests, 203 pass, 0 fail, 0 skipped. Lint and `vite build` not run.
- `windows` `npm audit --omit=dev` -> 0 vulnerabilities (production dependencies: electron-store, electron-updater).
- `windows` `npm audit` (all) -> 7 (6 moderate, 1 high), all `node-tar` advisories reached only through electron-builder (build tool, never shipped in the app).
- Android: not built or tested (Gradle not allowed). Locale key sets compared by script: Windows 6 locale files, 183 keys each, identical; Android `values`, `-nl`, `-de`, `-fr`, `-es`, `-it`: identical key sets, no extras.
- Secrets in git history (`git log --all -G`): the only hits for `BEGIN PRIVATE KEY` are generated test keys (`worker/src/push.test.js`); no Notion tokens, no keystores, no `.env`. `android/app/google-services.json` is tracked (Firebase client config, includes a Web API key).

## Second round, 2026-12-21

| Check | Before | After |
| --- | --- | --- |
| Windows `npm run check` | pass, 208 tests | pass, 253 tests |
| Worker `npm test` | pass, 36 tests | pass, 39 tests |
| Android `testDebugUnitTest lintDebug` | pass, 111 tests | pass, 153 tests |
