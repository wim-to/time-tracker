// Several actions at once on running timers, against a small Notion that answers late: every write
// must land on the entry it was meant for, and never undo another.
import test from 'node:test';
import assert from 'node:assert/strict';
const api = {};
globalThis.window = { notionAPI: api };
globalThis.document = { documentElement: { classList: { add() {}, remove() {} } } };
const { useStore, setPendingEditsFlusher, setPendingEditsSender, setPendingEditsReader } = await import('./useStore.js');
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

test('start of A changed, then B clicked: A keeps the new start', async () => {
  const pages = two(); setup(pages); await run('A', pages.A);
  const want = toNotionDateTime(ago(5));
  S().updateStartTime(ago(5));          // blur of the field, caused by the click on B
  await wait(1); S().loadRunningTimer(rt('B', pages.B)); await wait(150);
  assert.equal(pages.A.start, want);
});
test('Stop on A, then B clicked while it is being stopped: A is stopped', async () => {
  const pages = two(); setup(pages); await run('A', pages.A);
  S().stopTimer(); await wait(1); S().loadRunningTimer(rt('B', pages.B)); await wait(150);
  assert.equal(pages.A.status, 'Done', 'A still runs; toasts: ' + JSON.stringify(S().toasts.map((t) => t.message)));
});
test('start of A changed, Stop with end time, then B clicked: B is left alone', async () => {
  const pages = two(); setup(pages); await run('A', pages.A);
  S().updateStartTime(ago(5)); S().stopTimer(); await wait(1); S().loadRunningTimer(rt('B', pages.B)); await wait(200);
  assert.deepEqual([pages.A.status, pages.B.status], ['Done', 'Running']);
});
test('entry stopped on the phone, read fails once, stop write succeeds: end stays', async () => {
  const pages = two(); delete pages.B; const net = setup(pages); await run('A', pages.A);
  pages.A.end = toNotionDateTime(ago(2)); pages.A.status = 'Done'; const end = pages.A.end;
  net.readFails = true; await S().stopTimer();
  assert.equal(pages.A.end, end);
});
test('entry stopped on the phone, read fails once, start edited: end stays', async () => {
  const pages = two(); delete pages.B; const net = setup(pages); await run('A', pages.A);
  pages.A.end = toNotionDateTime(ago(2)); pages.A.status = 'Done'; const end = pages.A.end;
  net.readFails = true; await S().updateStartTime(ago(4));
  assert.equal(pages.A.end, end);
});
test('stopped on the phone: the next timer here does not get its Client', async () => {
  const pages = two(); delete pages.B; pages.A.client = 'Acme'; const net = setup(pages); await run('A', pages.A);
  assert.equal(S().extraValues.Client, 'Acme');
  pages.A.end = toNotionDateTime(ago(0)); pages.A.status = 'Done'; await S().loadRunningTimers();
  assert.equal(S().timer.running, false);
  await S().applyPreset('ws1', { id: 'p', name: 'Stand-up', pageTitle: 'Stand-up', extraValues: {} });
  assert.deepEqual(net.created[0].extra, {});
});
test('the same after deleting the running entry, with Start', async () => {
  const pages = two(); delete pages.B; pages.A.client = 'Acme'; const net = setup(pages); await run('A', pages.A);
  S().confirmDelete({ pageId: 'A', title: 'A' }, 'active'); await S().deleteEntry(); await wait(30);
  await S().startTimer();
  assert.deepEqual(net.created[0].extra, {});
});
test('play on an entry fails, then a preset: no project of the entry', async () => {
  const pages = { R: { start: toNotionDateTime(ago(5)), end: toNotionDateTime(ago(4)), status: 'Done', title: 'Old', project: 'proj1' } }; const net = setup(pages);
  net.writeFails = true; await S().startFromRecentEntry({ ...rt('R', pages.R) }); net.writeFails = false; await wait(20);
  assert.equal(S().timer.running, false);
  await S().applyPreset('ws1', { id: 'p', name: 'Stand-up', pageTitle: 'Stand-up', extraValues: { Client: '' } });
  assert.equal(net.created.at(-1).projectId, null);
});
test('Retry after a failed stop saves what was typed since', async () => {
  const pages = two(); delete pages.B; const net = setup(pages); await run('A', pages.A);
  net.writeFails = true; await S().stopTimer(); net.writeFails = false;
  let flushed = 0; setPendingEditsFlusher(async () => { flushed += 1; return true; });
  await S().toasts.find((x) => x.action).action.run(); setPendingEditsFlusher(null);
  assert.equal(pages.A.status, 'Done'); assert.equal(flushed, 1);
});
test('"+" stop under way: a start edit does not take the end away', async () => {
  const pages = two(); delete pages.B; setup(pages); await run('A', pages.A);
  S().onPlusButtonClicked(); S().onConfirmAlreadyRunning(); await wait(2); S().updateStartTime(ago(5)); await wait(200);
  assert.ok(pages.A.end); assert.equal(pages.A.status, 'Done');
});
test('date without a time: adopting and stopping keeps the date sensible', async () => {
  const d = toNotionDateTime(new Date()).slice(0, 10);
  const pages = { D: { start: d, status: 'Running', title: 'D' } }; setup(pages); await run('D', pages.D); await S().stopTimer();
  // Local midnight of that day, not UTC's, which can be the day before or hours into it.
  assert.equal(pages.D.start, toNotionDateTime(new Date(`${d}T00:00:00`)));
  assert.equal(pages.D.status, 'Done');
});
test('unsaved start survives switching to B and back', async () => {
  const pages = two(); const net = setup(pages); await run('A', pages.A);
  net.writeFails = true; await S().updateStartTime(ago(5)); net.writeFails = false;
  await run('B', pages.B); await run('A', pages.A); await S().stopTimer();
  assert.equal(pages.A.start, toNotionDateTime(ago(5)));
});
test('Stop fails offline: Retry ends the entry when Retry is clicked', async () => {
  const pages = two(); delete pages.B; const net = setup(pages); await run('A', pages.A);
  net.writeFails = true; const pressed = Date.now(); await S().stopTimer(); net.writeFails = false;
  const real = Date.now; const RD = Date; // 15 hours later
  globalThis.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(real() + 15 * 3600e3); } static now() { return real() + 15 * 3600e3; } };
  try { await S().toasts.find((x) => x.action).action.run(); } finally { globalThis.Date = RD; }
  assert.equal(Math.round((new Date(pages.A.end) - pressed) / 3600e3), 15);
});
test('cross-workspace switch: a cleared field is still cleared', async () => {
  const pages = two(); pages.A.client = 'Acme'; setup(pages, { workspaces: [WS, { ...WS, id: 'ws2', timeEntriesDbId: 'db2' }] }); await run('A', pages.A);
  setPendingEditsSender(() => S().updateTimerDetails('A', { Client: '' }));
  await S().loadRunningTimer({ ...rt('B', pages.B), workspaceId: 'ws2' }); setPendingEditsSender(null); await wait(80);
  assert.ok(!pages.A.client, 'Client is still ' + pages.A.client);
});
test('a preset does not start in another workspace that was picked while its fields load', async () => {
  const net = setup({}, { workspaces: [WS, { ...WS, id: 'ws2', timeEntriesDbId: 'db2' }], selectedWorkspaceId: 'ws2' });
  api.getDatabaseSchema = async () => { await wait(20); return { Client: { type: 'rich_text' } }; };
  const starting = S().applyPreset('ws1', { id: 'p', name: 'Stand-up', pageTitle: 'Stand-up', extraValues: {} });
  await wait(1); S().selectWorkspace('ws2'); await starting;
  assert.equal(net.created.length, 0);
  assert.equal(S().description, '');
});
test('the end time in the field is used when the entry is stopped from the tray', async () => {
  const pages = two(); delete pages.B; setup(pages); await run('A', pages.A);
  setPendingEditsReader(() => ({ end: ago(2) }));
  try { await S().stopTimerFromTray(); } finally { setPendingEditsReader(null); }
  assert.equal(pages.A.end, toNotionDateTime(ago(2)));
});
test('closing the message about a deleted entry leaves another running timer alone', async () => {
  const pages = two(); setup(pages); await run('B', pages.B);
  useStore.setState({ deletedPageInfo: { notionPageId: 'A', title: 'A' } });
  S().dismissDeletedPage();
  assert.equal(S().timer.running, true);
  assert.equal(S().timer.notionPageId, 'B');
});
