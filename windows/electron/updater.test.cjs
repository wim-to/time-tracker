const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { CHECK_EVERY_MS, FIRST_CHECK_MS, updatesEnabled, cleanVersion, createUpdater } = require('./updater.cjs');

function fakeUpdater() {
  const u = new EventEmitter();
  u.checks = 0;
  u.installs = [];
  u.checkForUpdates = () => {
    u.checks += 1;
    return Promise.resolve(null);
  };
  u.quitAndInstall = (...args) => u.installs.push(args);
  return u;
}
const noTimers = { setTimeout: () => {}, setInterval: () => {} };

test('only the installed real Windows app updates itself', () => {
  assert.equal(updatesEnabled({ isPackaged: true, name: 'time-tracker', platform: 'win32' }), true);
  assert.equal(updatesEnabled({ isPackaged: true, name: 'time-tracker-dev', platform: 'win32' }), false);
  // The name Electron gives the installed Dev build.
  assert.equal(updatesEnabled({ isPackaged: true, name: 'Time Tracker Dev', platform: 'win32' }), false);
  assert.equal(updatesEnabled({ isPackaged: true, name: 'Time Tracker', platform: 'win32' }), true);
  assert.equal(updatesEnabled({ isPackaged: false, name: 'time-tracker', platform: 'win32' }), false);
  assert.equal(updatesEnabled({ isPackaged: true, name: 'time-tracker', platform: 'linux' }), false);
});

test('versions are passed on only when they look like a version', () => {
  assert.equal(cleanVersion({ version: '1.4.0' }), '1.4.0');
  assert.equal(cleanVersion({ version: '1.4.0-beta.1' }), '1.4.0-beta.1');
  assert.equal(cleanVersion({ version: '<b>1</b>' }), null);
  assert.equal(cleanVersion(null), null);
});

test('downloads in the background and installs on quit', () => {
  const u = fakeUpdater();
  createUpdater({ autoUpdater: u, send: () => {}, timers: noTimers });
  assert.equal(u.autoDownload, true);
  assert.equal(u.autoInstallOnAppQuit, true);
});

test('tells the page once an update is downloaded, then installs it on request', () => {
  const u = fakeUpdater();
  const sent = [];
  const updater = createUpdater({ autoUpdater: u, send: (v) => sent.push(v), timers: noTimers });
  assert.equal(updater.install(), false);
  assert.deepEqual(u.installs, []);
  u.emit('update-downloaded', { version: '1.2.0' });
  assert.deepEqual(sent, ['1.2.0']);
  assert.equal(updater.ready(), '1.2.0');
  assert.equal(updater.install(), true);
  assert.deepEqual(u.installs, [[true, true]]);
});

test('checks shortly after start and then every six hours', () => {
  const u = fakeUpdater();
  const calls = [];
  const timers = { setTimeout: (fn, ms) => calls.push(['once', ms, fn]), setInterval: (fn, ms) => calls.push(['every', ms, fn]) };
  createUpdater({ autoUpdater: u, send: () => {}, timers }).start();
  assert.deepEqual(calls.map(([kind, ms]) => [kind, ms]), [['once', FIRST_CHECK_MS], ['every', CHECK_EVERY_MS]]);
  assert.equal(CHECK_EVERY_MS, 6 * 60 * 60 * 1000);
  calls[0][2]();
  assert.equal(u.checks, 1);
});

test('a failed check is logged, never thrown', async () => {
  const u = fakeUpdater();
  const logs = [];
  u.checkForUpdates = () => Promise.reject(new Error('offline'));
  const updater = createUpdater({ autoUpdater: u, send: () => {}, log: (m) => logs.push(m), timers: noTimers });
  updater.check();
  await new Promise((r) => setImmediate(r));
  u.checkForUpdates = () => {
    throw new Error('no app-update.yml');
  };
  updater.check();
  u.emit('error', new Error('github down'));
  assert.equal(logs.length, 3);
  assert.match(logs[0], /offline/);
});
