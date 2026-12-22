const { test } = require('node:test');
const assert = require('node:assert/strict');
const { accountKeyFrom, createAccountData, PROTECTED_FIELDS } = require('./accountData.cjs');

function memoryStore(initial = {}) {
  const data = { ...initial };
  const writes = [];
  return {
    data,
    /** What the file holds after each write: where it stays when the app is ended there. */
    writes,
    get: (key) => data[key],
    // As electron-store: one field, or an object with several in one write.
    set: (key, value) => {
      if (typeof key === 'object') Object.assign(data, key);
      else data[key] = value;
      writes.push(structuredClone(data));
    },
    delete: (key) => { delete data[key]; },
  };
}

const WORK = 'ws-work:user-1';
const HOME = 'ws-home:user-1';
const workSettings = () => ({
  workspaces: [{ id: 'a', name: 'Clients', timeEntriesDbId: 'db-work', presets: [{ id: 'p', name: 'Support' }] }],
  lastUsedWorkspaceId: 'a',
  settingsUpdatedAt: '2026-12-01T10:00:00.000Z',
  lastSyncedUpdatedAt: '2026-11-30T10:00:00.000Z',
  activeTimer: { notionPageId: 'page-work', workspaceId: 'a' },
  theme: 'dark',
  locale: 'nl-BE',
  alwaysOnTop: false,
});

test('the account is the Notion workspace and user of the sign-in', () => {
  const me = { bot: { owner: { type: 'user', user: { id: 'user-1' } }, workspace_id: 'ws-work' } };
  assert.equal(accountKeyFrom(me), 'ws-work:user-1');
  // The workspace id the sign-in came with is used when Notion's answer leaves it out.
  assert.equal(accountKeyFrom({ bot: { owner: { type: 'user', user: { id: 'user-1' } } } }, 'ws-home'), 'ws-home:user-1');
  assert.equal(accountKeyFrom({ bot: { owner: { type: 'workspace' }, workspace_id: 'ws-work' } }), null);
  assert.equal(accountKeyFrom({ bot: { owner: { type: 'user', user: { id: 'user-1' } } } }), null);
  assert.equal(accountKeyFrom(null), null);
});

test('the first sign-in after updating keeps the settings and records whose they are', () => {
  const store = memoryStore(workSettings());
  const accounts = createAccountData(store);
  assert.equal(accounts.owner(), null);
  assert.equal(accounts.signedInAs(WORK), 'adopted');
  assert.equal(accounts.owner(), WORK);
  assert.deepEqual(store.data.workspaces, workSettings().workspaces);
  assert.deepEqual(store.data.activeTimer, workSettings().activeTimer);
});

test('the same account signing in again keeps everything, the running timer included', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  assert.equal(accounts.signedInAs(WORK), 'same');
  assert.deepEqual(store.data, { ...workSettings(), dataAccount: WORK });
});

test('another account starts empty: no workspaces, timer or sync times of the first one', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  assert.equal(accounts.signedInAs(HOME), 'switched');
  assert.equal(accounts.owner(), HOME);
  assert.deepEqual(store.data.workspaces, []);
  assert.equal(store.data.lastUsedWorkspaceId, null);
  assert.equal(store.data.activeTimer, null);
  // With these empty, the first sync takes the new account's settings and uploads nothing.
  assert.equal(store.data.settingsUpdatedAt, null);
  assert.equal(store.data.lastSyncedUpdatedAt, null);
  // An account that is new here starts with the preferences in use on this PC.
  assert.equal(store.data.theme, 'dark');
  assert.equal(store.data.locale, 'nl-BE');
  assert.equal(store.data.alwaysOnTop, false);
});

test('ended halfway a switch, the settings are never gone or under the other account', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  createAccountData(store).signedInAs(HOME);
  assert.ok(store.writes.length > 0);
  for (const file of store.writes) {
    const work = file.dataAccount === WORK ? file : file.otherAccountsData?.[WORK];
    assert.deepEqual(work?.workspaces, workSettings().workspaces);
    if (file.dataAccount === HOME) assert.deepEqual([file.workspaces, file.activeTimer], [[], null]);
  }
});

test('going back to the first account brings its settings back, and sets the second aside', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  accounts.signedInAs(HOME);
  store.set('workspaces', [{ id: 'h', name: 'Home', timeEntriesDbId: 'db-home' }]);
  store.set('settingsUpdatedAt', '2026-12-04T08:00:00.000Z');

  assert.equal(accounts.signedInAs(WORK), 'switched');
  const work = workSettings();
  assert.deepEqual(store.data.workspaces, work.workspaces);
  assert.equal(store.data.lastUsedWorkspaceId, 'a');
  assert.equal(store.data.settingsUpdatedAt, work.settingsUpdatedAt);
  assert.equal(store.data.lastSyncedUpdatedAt, work.lastSyncedUpdatedAt);
  // The running timer is not kept aside: the app finds it again in Notion.
  assert.equal(store.data.activeTimer, null);
  assert.deepEqual(Object.keys(store.data.otherAccountsData), [HOME]);

  assert.equal(accounts.signedInAs(HOME), 'switched');
  assert.deepEqual(store.data.workspaces, [{ id: 'h', name: 'Home', timeEntriesDbId: 'db-home' }]);
  assert.equal(store.data.settingsUpdatedAt, '2026-12-04T08:00:00.000Z');
  assert.deepEqual(Object.keys(store.data.otherAccountsData), [WORK]);
});

test('an account without workspaces leaves nothing behind', () => {
  const store = memoryStore({ workspaces: [], dataAccount: WORK, settingsUpdatedAt: '2026-12-01T10:00:00.000Z' });
  const accounts = createAccountData(store);
  accounts.signedInAs(HOME);
  assert.equal('otherAccountsData' in store.data, false);
  assert.equal(store.data.settingsUpdatedAt, null);
});

test('adopt only records an owner when there is none', () => {
  const store = memoryStore(workSettings());
  const accounts = createAccountData(store);
  assert.equal(accounts.adopt(null), false);
  assert.equal(accounts.adopt(WORK), true);
  assert.equal(accounts.adopt(HOME), false);
  assert.equal(accounts.owner(), WORK);
});

test('an account is required', () => {
  const accounts = createAccountData(memoryStore(workSettings()));
  assert.throws(() => accounts.signedInAs(''), /account/);
  assert.throws(() => accounts.signedInAs(null), /account/);
});

test('the renderer never gets the other accounts\' settings, and may not write the fields', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  accounts.signedInAs(HOME);
  const view = accounts.forRenderer(store.data);
  assert.equal('otherAccountsData' in view, false);
  assert.equal('dataAccount' in view, false);
  assert.deepEqual(view.workspaces, []);
  assert.deepEqual(PROTECTED_FIELDS, ['dataAccount', 'otherAccountsData']);
});

test('what the first account was last in step with is not the next account\'s', () => {
  const synced = { updatedAt: '2026-11-30T10:00:00.000Z', workspaces: workSettings().workspaces };
  const store = memoryStore({ ...workSettings(), syncedSettings: synced, dataAccount: WORK });
  const accounts = createAccountData(store);
  accounts.signedInAs(HOME);
  assert.equal(store.data.syncedSettings, null);
  accounts.signedInAs(WORK);
  assert.deepEqual(store.data.syncedSettings, synced);
});

test('a change the UI made for the previous account is not taken as the new account\'s', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  const seen = accounts.version();
  assert.equal(accounts.isCurrent(seen), true);
  accounts.signedInAs(WORK);
  assert.equal(accounts.isCurrent(seen), true);
  accounts.signedInAs(HOME);
  assert.equal(accounts.isCurrent(seen), false);
  assert.equal(accounts.isCurrent(undefined), false);
  assert.equal(accounts.isCurrent(accounts.version()), true);
  for (const key of ['workspaces', 'activeTimer', 'syncedSettings', 'sentSettings', 'settingsUpdatedAt', 'workspaces.0', 'theme', 'locale']) assert.equal(accounts.isAccountBound(key), true);
  for (const key of ['alwaysOnTop', 'miniMode']) assert.equal(accounts.isAccountBound(key), false);
});

test('theme, language and formats come back with the account they were chosen in', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK });
  const accounts = createAccountData(store);
  accounts.signedInAs(HOME);
  store.set('theme', 'light');
  store.set('locale', 'fr');
  store.set('alwaysOnTop', true);
  accounts.signedInAs(WORK);
  assert.equal(store.data.theme, 'dark');
  assert.equal(store.data.locale, 'nl-BE');
  // Never chosen: the default, not the other account's.
  assert.equal(store.data.timeFormat, '24h');
  // The window options are this PC's.
  assert.equal(store.data.alwaysOnTop, true);
});

test('an account set aside by an earlier version gets the preferences it last synced', () => {
  const store = memoryStore({
    ...workSettings(),
    dataAccount: WORK,
    otherAccountsData: { [HOME]: { workspaces: [{ id: 'h' }], syncedSettings: { theme: 'light', locale: 'en' } } },
  });
  createAccountData(store).signedInAs(HOME);
  assert.equal(store.data.theme, 'light');
  assert.equal(store.data.locale, 'en');
});

test('an account set aside with neither gets the defaults, not the other account\'s, and takes the server\'s next', () => {
  const synced = '2026-12-01T10:00:00.000Z';
  const setAside = (dates) => memoryStore({ ...workSettings(), dataAccount: WORK, otherAccountsData: { [HOME]: { workspaces: [{ id: 'h' }], ...dates } } });
  const store = setAside({ settingsUpdatedAt: synced, lastSyncedUpdatedAt: synced });
  createAccountData(store).signedInAs(HOME);
  assert.equal(store.data.theme, 'auto');
  assert.equal(store.data.locale, 'system');
  // In step with a copy that isn't the server's any more: the next sync takes what is there.
  assert.equal(store.data.settingsUpdatedAt, store.data.lastSyncedUpdatedAt);
  assert.ok(store.data.lastSyncedUpdatedAt < synced);
  // A change that was never sent stays one.
  const changed = setAside({ settingsUpdatedAt: '2026-12-02T10:00:00.000Z', lastSyncedUpdatedAt: synced });
  createAccountData(changed).signedInAs(HOME);
  assert.deepEqual([changed.data.settingsUpdatedAt, changed.data.lastSyncedUpdatedAt], ['2026-12-02T10:00:00.000Z', synced]);
});

test('the previous sign-in is gone before its settings are replaced, and back when that fails', () => {
  const store = memoryStore({ ...workSettings(), dataAccount: WORK, notionAuth: 'work' });
  const options = { beforeSwitch: () => { store.set('notionAuth', null); return () => store.set('notionAuth', 'work'); } };
  createAccountData(store, options).signedInAs(HOME);
  // Wherever the app is ended, the sign-in in the file is never next to another account's settings.
  for (const file of store.writes) assert.ok(file.notionAuth === null || file.dataAccount === WORK);

  const failing = memoryStore({ ...workSettings(), dataAccount: WORK, notionAuth: 'work' });
  const set = failing.set;
  failing.set = (key, value) => { if (typeof key === 'object') throw new Error('disk full'); set(key, value); };
  const accounts = createAccountData(failing, { beforeSwitch: () => { failing.set('notionAuth', null); return () => failing.set('notionAuth', 'work'); } });
  assert.throws(() => accounts.signedInAs(HOME), /disk full/);
  assert.deepEqual([failing.data.notionAuth, failing.data.dataAccount, accounts.version()], ['work', WORK, 1]);
  // The same account again: nothing is replaced, so nobody is signed out.
  accounts.signedInAs(WORK);
  assert.equal(failing.data.notionAuth, 'work');
});

test('when tidying up after the switch fails, the switch still counts: the UI with the old settings is refused', () => {
  const store = memoryStore({ ...workSettings(), workspaces: [] });
  const data = createAccountData(store);
  data.signedInAs(WORK);
  const seen = data.version();
  store.delete = () => { throw new Error('EPERM'); };
  assert.equal(data.signedInAs(HOME), 'switched');
  assert.equal(data.owner(), HOME);
  assert.equal(data.isCurrent(seen), false);
});
