// The whole-tree vulnerability check for CI: `npm run audit:all`.
// Runs `npm audit --json` over every dependency (also Electron, React and the build tools, which
// `npm audit --omit=dev` leaves out) and fails on any high or critical advisory that is not
// listed below. A listed advisory that is gone only gives a warning. The rule itself is in
// audit-lib.mjs (unit tested). Needs the network.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateAudit, staleWarning } from './audit-lib.mjs';

// Advisories that are known and accepted for now. Each entry says why and when it goes away.
// An id that no longer shows up in the audit gives a warning on the run: remove it from this list then.
const EXCEPTIONS = [
  {
    package: 'plist',
    reason:
      'Only fixed in plist 5. electron-builder (app-builder-lib, @electron/osx-sign, ' +
      '@electron/universal) asks for plist 3. plist reads Apple property lists while macOS apps ' +
      'are built; this app only builds for Windows and plist is not part of the installed app.',
    until: 'electron-builder accepts plist 5: update it, run `npm audit fix` and delete this entry.',
    ids: ['GHSA-rwwr-mcmf-whxp'],
  },
  {
    package: 'tar',
    reason:
      'Only fixed in tar 8. electron-builder (app-builder-lib, node-gyp) still asks for tar 7, so ' +
      '`npm audit fix` cannot move it. tar is used while the installer is built, on archives ' +
      'electron-builder downloads itself; it is not part of the installed app.',
    until: 'electron-builder accepts tar 8: update it, run `npm audit fix` and delete this entry.',
    ids: [
      'GHSA-25mm-r35j-6hgm',
      'GHSA-mhqm-9wj8-w7r4',
      'GHSA-jmj2-9c5q-vw73',
      'GHSA-hqgx-p3r3-2cfg',
      'GHSA-gvrf-jx37-rjv5',
      'GHSA-6wwr-g865-f46r',
      'GHSA-4pf9-5fpx-xmr6',
      'GHSA-3wwj-8j6r-q339',
      'GHSA-98v3-7xjr-fg83',
      'GHSA-wpwg-r92p-fjjh',
      'GHSA-rgjp-p5j7-w36x',
      'GHSA-qv2w-fc3h-pm27',
      'GHSA-mpg7-vg3p-wc3m',
      'GHSA-ffhw-4r4q-5cwv',
      'GHSA-7c32-79xj-j3jp',
      'GHSA-72fp-85cc-g945',
      'GHSA-xm6h-2993-3ch9',
      'GHSA-9hmx-4f52-v64x',
      'GHSA-9239-v992-p74f',
      'GHSA-5qxq-cgm8-6j7r',
      'GHSA-343g-5v7x-x325',
    ],
  },
];

const EXCEPTIONS_FILE = 'windows/scripts/audit.mjs';
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

// npm exits with 1 when it finds anything at all; the JSON on stdout is what counts.
const run = spawnSync('npm', ['audit', '--json'], {
  cwd: APP_DIR,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  shell: process.platform === 'win32',
});

let report = null;
try {
  report = JSON.parse(run.stdout);
} catch {
  // Handled below.
}
if (!report || report.error || !report.vulnerabilities) {
  console.error('npm audit gave no usable answer, so nothing was checked.');
  console.error(report?.error ? JSON.stringify(report.error, null, 2) : run.stderr || run.error?.message || run.stdout);
  process.exit(2);
}

const { ok, failures, excepted, stale } = evaluateAudit(report, EXCEPTIONS);
const counts = report.metadata?.vulnerabilities;
if (counts) {
  console.log(`npm audit: ${counts.total} findings (${counts.critical} critical, ${counts.high} high, ${counts.moderate} moderate, ${counts.low} low).`);
}
if (excepted.length) {
  console.log(`\nAccepted for now (${excepted.length}), see EXCEPTIONS in scripts/audit.mjs:`);
  for (const a of excepted) console.log(`  ${a.package}  ${a.id}  ${a.severity}`);
}
if (failures.length) {
  console.error(`\nHigh or critical advisories that are not accepted (${failures.length}):`);
  for (const a of failures) console.error(`  ${a.package}  ${a.severity}  ${a.title}\n    ${a.url || a.id}`);
  console.error('\nTry `npm audit fix` (never `--force`). Add an exception only with a reason and an end condition.');
}
if (stale.length) {
  // Not a risk, so a warning (GitHub shows it on the run and the pull request), not a failure.
  console.log(`\nExceptions that are no longer needed (${stale.length}); remove them from ${EXCEPTIONS_FILE}:`);
  for (const s of stale) console.log(`  ${s.package}  ${s.id}`);
  console.log(staleWarning(stale, EXCEPTIONS_FILE));
}
if (!ok) process.exit(1);
console.log('\nNo high or critical advisory outside the accepted list.');
