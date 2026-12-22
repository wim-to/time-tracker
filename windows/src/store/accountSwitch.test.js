// What was under way for one Notion account while another one signs in.
import test from 'node:test';
import assert from 'node:assert/strict';

const api = {
  saveSettings: async () => {}, setTimerRunning: () => {}, notifySettingsChanged: () => {},
  fetchRunningTimers: async () => [], fetchRecentEntries: async () => [], fetchDatabasePages: async () => [],
  getPageProperties: async () => ({}), getDatabaseSchema: async () => ({}),
  createTimeEntry: async () => ({ pageId: 'new' }), stopTimeEntry: async () => ({ ok: true }),
  getSyncedSettings: async () => null, putSyncedSettings: async () => ({ accepted: true }),
};
globalThis.window = { notionAPI: api };
globalThis.document = { documentElement: { classList: { add() {}, remove() {} } } };
globalThis.setInterval = () => 0;
const tick = () => new Promise((r) => setTimeout(r, 5));
const map = { timeEntryTitleProp: 'Name', timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusDone: 'Done' };
const wsA = { id: 'wsA', name: 'A', timeEntriesDbId: 'db-A', extraProps: [{ propName: 'Client' }], propertyMap: map, presets: [], roundingMinutes: 0 };
const wsB = { id: 'wsB', name: 'B', timeEntriesDbId: 'db-B', extraProps: [], propertyMap: map, presets: [], roundingMinutes: 0 };
const T0 = '2026-12-01T00:00:00.000Z';

// Must be first: init() runs once.
test('an account that signs in while the app starts does not get the running timer of the other', async () => {
  const { useStore } = await import('./useStore.js');
  let onAuth; let settings = { workspaces: [wsA], syncEnabled: false, activeTimer: { notionPageId: 'page-A', workspaceId: 'wsA', roundedStart: T0, rawStart: T0, description: 'A secret', propertyMap: map } };
  api.getSettings = async () => settings;
  api.getNotionAccount = async () => ({ workspaceName: 'A' });
  api.onAuthChanged = (f) => { onAuth = f; };
  let schema; api.getDatabaseSchema = () => new Promise((r) => { schema = r; });
  const init = useStore.getState().init();
  await tick();
  settings = { workspaces: [] };
  onAuth({ account: { workspaceName: 'B' }, reason: 'signedIn', accountChanged: true });
  await tick();
  schema({ Client: { type: 'rich_text' } });
  await init; await tick();
  assert.equal(useStore.getState().timer.notionPageId, null);
});

const signInB = async (useStore, extra = {}) => {
  api.getSettings = async () => ({ workspaces: [wsB], lastUsedWorkspaceId: 'wsB', ...extra });
  const p = useStore.getState().switchedAccount();
  useStore.setState({ notionAccount: { workspaceName: 'B' } });
  await p;
};
const idle = { notionAccount: { workspaceName: 'A' }, workspaces: [wsA], selectedWorkspaceId: null, description: '', extraFieldDefs: [], extraValues: {}, extrasLoading: false, isStarting: false, isStopping: false, toasts: [], syncing: false };
const reset = (useStore, more = {}) => useStore.setState({ ...idle, timer: { ...useStore.getState().timer, running: false, notionPageId: null }, ...more });

test('a preset started just before a switch creates nothing for the new account', async () => {
  const { useStore } = await import('./useStore.js');
  reset(useStore);
  const created = []; api.createTimeEntry = async (p) => { created.push([p.dbId, p.title]); return { pageId: 'x' }; };
  let schema; api.getDatabaseSchema = () => new Promise((r) => { schema = r; });
  const run = useStore.getState().applyPreset('wsA', { pageTitle: 'A secret', extraValues: { Client: 'Acme' } });
  await tick();
  await signInB(useStore);
  schema({ Client: { type: 'rich_text' } });
  await run;
  assert.deepEqual(created, []);
});

test('a recent entry started just before a switch creates nothing for the new account', async () => {
  const { useStore } = await import('./useStore.js');
  reset(useStore);
  api.getDatabaseSchema = async () => ({ Client: { type: 'rich_text' } });
  const created = []; api.createTimeEntry = async (p) => { created.push([p.dbId, p.title]); return { pageId: 'x' }; };
  let page; api.getPageProperties = () => new Promise((r) => { page = r; });
  const run = useStore.getState().startFromRecentEntry({ pageId: 'old', workspaceId: 'wsA', title: 'A secret', startISO: T0 });
  await tick();
  await signInB(useStore);
  page({});
  await run;
  api.getPageProperties = async () => ({});
  assert.deepEqual(created, []);
});

test('"Stop and start new" does not go on in the new account', async () => {
  const { useStore } = await import('./useStore.js');
  reset(useStore, { selectedWorkspaceId: 'wsA', workspaces: [{ ...wsA, extraProps: [] }], timer: { running: true, notionPageId: 'page-A', workspaceId: 'wsA', rawStart: new Date(T0), roundedStart: new Date(T0), tickInterval: null, propertyMap: map } });
  const created = []; api.createTimeEntry = async (p) => { created.push([p.dbId, p.title]); return { pageId: 'x' }; };
  let page; api.getPageProperties = () => new Promise((r) => { page = r; });
  await useStore.getState().applyPreset('wsA', { pageTitle: 'A secret' });
  useStore.getState().onConfirmAlreadyRunning();
  await tick();
  await signInB(useStore);
  page({});
  await tick();
  api.getPageProperties = async () => ({});
  assert.deepEqual(created, []);
  assert.equal(useStore.getState().description, '');
});

test('the Retry of a stop that failed is gone after a switch', async () => {
  const { useStore } = await import('./useStore.js');
  const timer = (p, w) => ({ running: true, notionPageId: p, workspaceId: w, rawStart: new Date(T0), roundedStart: new Date(T0), tickInterval: null, propertyMap: map });
  reset(useStore, { selectedWorkspaceId: 'wsA', timer: timer('page-A', 'wsA') });
  api.stopTimeEntry = async () => { throw new Error('Network error reaching Notion'); };
  await useStore.getState().stopTimer(new Date('2026-12-01T01:00:00.000Z'));
  await signInB(useStore);
  const toast = useStore.getState().toasts.find((x) => x.action);
  useStore.setState({ timer: timer('page-B', 'wsB') });
  const stopped = []; api.stopTimeEntry = async (p) => { stopped.push([p.pageId, p.endISO]); };
  await toast?.action.run();
  assert.equal(toast, undefined);
  assert.deepEqual(stopped, []);
});

test('the language and theme of one account are not uploaded as those of the other', async () => {
  const { useStore } = await import('./useStore.js');
  reset(useStore, { syncEnabled: true, locale: 'fr', theme: 'dark' });
  const remote = { updatedAt: T0, workspaces: [wsB], theme: 'light', locale: 'en', dateFormat: useStore.getState().dateFormat, timeFormat: '24h', showNotionLink: true, showArchiveAction: true };
  api.getSyncedSettings = async () => remote;
  const puts = []; api.putSyncedSettings = async (p) => { puts.push(p); return { accepted: true, payload: p }; };
  await signInB(useStore, { settingsUpdatedAt: T0, lastSyncedUpdatedAt: T0, syncedSettings: remote, theme: 'light', locale: 'en' });
  await useStore.getState().syncNow();
  assert.equal(puts.length, 0);
  await useStore.getState().savePreset({ workspaceId: 'wsB', name: 'P', pageTitle: 'P', extraValues: {} });
  await useStore.getState().syncNow();
  assert.deepEqual([puts[0].locale, puts[0].theme], ['en', 'light']);
});
