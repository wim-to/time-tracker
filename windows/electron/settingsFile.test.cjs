const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
// The same settings library electron-store is built on, without Electron.
const Conf = createRequire(require.resolve('electron-store/package.json'))('conf');
const { openSettings, BACKUP_SUFFIX } = require('./settingsFile.cjs');

const openIn = (cwd) => () =>
  new Conf({ cwd, configName: 'config', projectVersion: '1.0.0', encryptionKey: 'k', defaults: { workspaces: [] } });

function tempFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'config.json') };
}

test('a damaged settings file is set aside and the app starts with new settings', (t) => {
  const { dir, file } = tempFolder(t);
  openIn(dir)().set('workspaces', [{ id: 'a' }]);
  const damaged = fs.readFileSync(file).subarray(0, 40);
  fs.writeFileSync(file, damaged);
  assert.throws(openIn(dir));

  const store = openSettings({ open: openIn(dir), file, fs });
  assert.deepEqual(store.get('workspaces'), []);
  assert.deepEqual(fs.readFileSync(file + BACKUP_SUFFIX), damaged);
});

test('an empty settings file, as a power failure can leave it, does not stop the app', (t) => {
  const { dir, file } = tempFolder(t);
  fs.writeFileSync(file, '');
  assert.deepEqual(openSettings({ open: openIn(dir), file, fs }).get('workspaces'), []);
});

test('a good settings file is opened as it is', (t) => {
  const { dir, file } = tempFolder(t);
  openIn(dir)().set('workspaces', [{ id: 'a' }]);
  assert.deepEqual(openSettings({ open: openIn(dir), file, fs }).get('workspaces'), [{ id: 'a' }]);
  assert.equal(fs.existsSync(file + BACKUP_SUFFIX), false);
});

test('a file that cannot be opened for another reason is left alone', () => {
  const err = Object.assign(new Error('no access'), { code: 'EACCES' });
  assert.throws(() => openSettings({ open: () => { throw err; }, file: 'x', fs: {} }), err);
});
