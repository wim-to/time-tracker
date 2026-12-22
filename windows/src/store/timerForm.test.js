// The timer form against a small Notion that answers late or not at all: what is on screen belongs to
// the entry shown, and "not loaded" is never taken for "empty".
import test from 'node:test';
import assert from 'node:assert/strict';
const api = {};
globalThis.window = { notionAPI: api };
globalThis.document = { documentElement: { classList: { add() {}, remove() {} } } };
const { useStore } = await import('./useStore.js');
const { toNotionDateTime } = await import('../lib/format.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (h) => new Date(Math.floor(Date.now() / 60000) * 60000 - h * 3600e3);
const pm = { timeEntryTitleProp: 'Name', timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusRunning: 'Running', timeEntryStatusDone: 'Done', timeEntryRelationProp: 'Project' };
const WS = { id: 'ws1', name: 'Work', roundingMinutes: 0, timeEntriesDbId: 'db1', propertyMap: pm, extraProps: [{ propName: 'Client' }] };
const S = () => useStore.getState();
/** A small Notion: pages by id; reads 5 ms, writes 30 ms. */
function setup(pages, over = {}) {
  clearInterval(S().timer.tickInterval);
  const net = { readFails: false, writeFails: false, readMs: 5, created: [], saved: [] };
  const props = (p) => ({ Name: { type: 'title', title: [{ plain_text: p.title || '' }] }, Date: { date: { start: p.start, end: p.end ?? null } }, Status: { status: { name: p.status } }, Client: { rich_text: p.client ? [{ plain_text: p.client }] : [] }, Project: { relation: p.project ? [{ id: p.project }] : [] } });
  Object.assign(api, {
    saveSettings: async (d) => { net.saved.push(d); }, setTimerRunning() {}, notifySettingsChanged() {},
    getPageProperties: async (id) => { const v = props(pages[id]); await wait(net.readMs); if (net.readFails) throw new Error('Network error reaching Notion: x'); return v; },
    updatePage: async (id, v) => { await wait(30); if (net.writeFails) throw new Error('Network error reaching Notion: x'); const p = pages[id]; if (v.Date) { p.start = v.Date.date.start; p.end = v.Date.date.end; } if (v.Name) p.title = v.Name.title[0].text.content; if (v.Client) p.client = v.Client.rich_text[0]?.text.content; },
    stopTimeEntry: async ({ pageId, startISO, endISO }) => { await wait(20); if (net.writeFails) throw new Error('Network error reaching Notion: x'); Object.assign(pages[pageId], { start: startISO, end: endISO, status: 'Done' }); },
    createTimeEntry: async (p) => { net.created.push(p); if (net.writeFails) throw new Error('Network error reaching Notion: x'); const id = 'new' + net.created.length; pages[id] = { start: p.startISO, status: 'Running', title: p.title }; return { pageId: id }; },
    fetchRunningTimers: async () => { await wait(5); if (net.readFails) throw new Error('x'); return Object.entries(pages).filter(([, p]) => p.status === 'Running').map(([pageId, p]) => ({ pageId, title: p.title, startISO: p.start })); },
    fetchRecentEntries: async () => [], fetchDatabasePages: async () => [],
    getDatabaseSchema: async () => ({ Client: { type: 'rich_text' } }),
    deletePage: async (id) => { await wait(5); pages[id].status = 'gone'; },
  });
  useStore.setState({ notionAccount: { workspaceName: 'T' }, workspaces: [WS], selectedWorkspaceId: 'ws1', selectedProjectId: null, description: '', extraFieldDefs: [{ name: 'Client', type: 'rich_text', options: [] }], extraValues: { Client: '' }, extrasLoading: false, isStarting: false, isStopping: false, preparingStart: false, runningTimers: [], runningTimersLoading: false, recentlyStopped: {}, toasts: [], pendingStartAction: null, showAlreadyRunningWarning: false, syncEnabled: false,
    timer: { ...S().timer, running: false, notionPageId: null, tickInterval: null }, ...over });
  return net;
}
const rt = (id, p) => ({ pageId: id, title: p.title, startISO: p.start, workspaceId: 'ws1', workspaceName: 'Work', propertyMap: pm });
async function run(id, p) { await S().loadRunningTimer(rt(id, p)); }
const two = () => ({ A: { start: toNotionDateTime(ago(3)), status: 'Running', title: 'A' }, B: { start: toNotionDateTime(ago(1)), status: 'Running', title: 'B' } });
test.afterEach(async () => { await wait(120); clearInterval(S().timer.tickInterval); });

const PRESET = { id: 'p', name: 'Stand-up', pageTitle: 'Stand-up', extraValues: { Client: 'Acme' } };
const wsN = (n, over = {}) => ({ ...WS, id: 'ws' + n, timeEntriesDbId: 'db' + n, ...over });
const REQUIRED = { ...WS, extraProps: [{ propName: 'Client', required: true }] };
const offline = async () => { throw new Error('Network error reaching Notion: x'); };

test('started without internet: once it is back, a preset has its extra fields again', async () => {
  const net = setup({}, { selectedWorkspaceId: null });
  const ok = api.getDatabaseSchema;
  api.getDatabaseSchema = offline;
  await S().selectWorkspace('ws1');
  api.getDatabaseSchema = ok;               // online again
  S().refreshAll(); await wait(60);         // and refreshed
  await S().applyPreset('ws1', PRESET);
  assert.deepEqual(net.created[0].extra, { Client: { rich_text: [{ text: { content: 'Acme' } }] } });
});
test('while the extra fields cannot be loaded nothing is started without them, and a message says so', async () => {
  const net = setup({}, { selectedWorkspaceId: null });
  api.getDatabaseSchema = offline;
  await S().selectWorkspace('ws1');
  useStore.setState({ toasts: [] });
  await S().applyPreset('ws1', PRESET);
  assert.equal(await S().startTimer(), false);
  assert.equal(net.created.length, 0);
  assert.equal(S().isStarting, false);
  assert.ok(S().toasts.length > 0);
});
test('options that cannot be loaded do not keep a timer from starting', async () => {
  const net = setup({}, { selectedWorkspaceId: null });
  api.getDatabaseSchema = async () => ({ Client: { type: 'people' } });
  api.listUsers = async () => { throw new Error('No access to users'); };
  await S().selectWorkspace('ws1');
  assert.equal(await S().startTimer(), true);
  assert.equal(net.created.length, 1);
});
test('a required field that is empty still blocks Stop after the fields failed to load once', async () => {
  const pages = two(); delete pages.B;
  setup(pages, { selectedWorkspaceId: null, workspaces: [REQUIRED] });
  const ok = api.getDatabaseSchema;
  api.getDatabaseSchema = offline;
  await run('A', pages.A); api.getDatabaseSchema = ok;
  await S().stopTimer();
  assert.equal(pages.A.status, 'Running');
});
test('a required field that is filled in does not block Stop when its value could not be read before', async () => {
  const pages = two(); delete pages.B; pages.A.client = 'Acme';
  const net = setup(pages, { workspaces: [REQUIRED] });
  net.readFails = true;
  await run('A', pages.A);
  net.readFails = false;
  await S().stopTimer();
  assert.equal(pages.A.status, 'Done');
});
test('two running timers clicked quickly: the last one is shown, under its own workspace', async () => {
  const pages = { ...two(), C: { start: toNotionDateTime(ago(2)), status: 'Running', title: 'C' } };
  setup(pages, { workspaces: [wsN(1), wsN(2, { roundingMinutes: 0 }), wsN(3, { roundingMinutes: 60 })] });
  api.getDatabaseSchema = async () => { await wait(20); return { Client: { type: 'rich_text' } }; };
  await run('A', pages.A);
  S().loadRunningTimer({ ...rt('B', pages.B), workspaceId: 'ws2' });
  await wait(8);
  S().loadRunningTimer({ ...rt('C', pages.C), workspaceId: 'ws3' });
  await wait(100);
  assert.deepEqual([S().timer.notionPageId, S().timer.workspaceId], ['C', 'ws3']);
});
test('a preset clicked while the stored timer is being restored asks first, and does not touch it', async () => {
  const pages = two(); delete pages.B; pages.A.title = 'Long job'; const net = setup(pages);
  const settings = { workspaces: [{ ...WS, presets: [] }], syncEnabled: false, activeTimer: { notionPageId: 'A', roundedStart: pages.A.start, rawStart: pages.A.start, workspaceId: 'ws1', description: 'Long job', propertyMap: pm, extraValues: {} } };
  Object.assign(api, { getSettings: async () => settings, getNotionAccount: async () => ({ workspaceName: 'T' }), setNativeTheme() {} });
  api.getDatabaseSchema = async () => { await wait(40); return { Client: { type: 'rich_text' } }; };
  const si = globalThis.setInterval; globalThis.setInterval = (f, ms) => { const h = si(f, ms); h.unref(); return h; };
  const init = S().init(); await wait(10);
  await S().applyPreset('ws1', PRESET);
  await init; await wait(100);
  assert.equal(net.created.length, 0);
  assert.equal(S().showAlreadyRunningWarning, true);
  assert.deepEqual([S().timer.notionPageId, S().description], ['A', 'Long job']);
});
test('switching to another timer never shows the extra fields of the one before', async () => {
  const pages = two(); pages.A.client = 'Acme'; const net = setup(pages); await run('A', pages.A);
  net.readFails = true; await run('B', pages.B);
  assert.notEqual(S().extraValues.Client, 'Acme');
});
test('a refresh read before a save does not put the old value back', async () => {
  const pages = two(); delete pages.B; pages.A.client = 'Old'; const net = setup(pages); await run('A', pages.A);
  net.readMs = 60; S().refreshActiveTimerFieldsFromNotion('A', 'ws1', pm);
  await S().updateTimerDetails('A', { Client: 'New' });
  assert.equal(S().extraValues.Client, 'New'); await wait(60);
  assert.equal(pages.A.client, 'New');
  assert.equal(S().extraValues.Client, 'New');
});
test('what a sync brought in while the workspace dialog was open stays, unless changed in the dialog', async () => {
  setup({});
  const opened = { ...WS, presets: [] };
  useStore.setState({ workspaces: [{ ...opened, name: 'Renamed', roundingMinutes: 30, extraProps: [{ propName: 'Client', required: true }], presets: [PRESET] }] });
  await S().updateWorkspace({ ...opened, color: '#ff0000', roundingMinutes: 5 }, opened);
  const [w] = S().workspaces;
  assert.deepEqual([w.name, w.color, w.roundingMinutes, w.extraProps[0].required, w.presets.length], ['Renamed', '#ff0000', 5, true, 1]);
});
