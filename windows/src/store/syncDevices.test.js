// Several devices syncing through the server's own code (worker/src/sync.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsOperation } from '../../../worker/src/sync.js';

globalThis.document = { documentElement: { classList: { add() {}, remove() {} } } };
let clock = Date.UTC(2026, 11, 22, 10);
let skew = 0;
Date.now = () => clock + skew;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function makeServer() {
  const m = new Map();
  const s = { m, puts: 0, get: async (k) => clone(m.get(k)), put: async (k, v) => { m.set(k, clone(v)); }, delete: async (k) => { m.delete(k); } };
  s.op = async (method, body) => { if (method === 'PUT') s.puts++; const r = await settingsOperation(s, method, clone(body), clock); return { status: r.status, data: await r.json() }; };
  return s;
}
/** What SyncPayloadJson.kt keeps: values as text, every field written out, unknown fields dropped. */
const android = (p) => p && ({ ...p, workspaces: p.workspaces.map((w) => ({
  id: w.id, name: w.name || '', timeEntriesDbId: w.timeEntriesDbId || '', projectsDbId: w.projectsDbId || '', roundingMinutes: w.roundingMinutes ?? 15,
  propertyMap: Object.fromEntries(['timeEntryTitleProp', 'timeEntryDateProp'].map((k) => [k, w.propertyMap?.[k] || ''])),
  extraProps: (w.extraProps || []).map((e) => ({ propName: e.propName, type: e.type || 'rich_text', required: !!e.required, ...(e.defaultValue ? { defaultValue: e.defaultValue } : {}) })),
  presets: (w.presets || []).map((x) => ({ id: x.id, name: x.name, pageTitle: x.pageTitle || '', extraValues: Object.fromEntries(Object.entries(x.extraValues || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)])) })),
  color: w.color || '', descriptionRequired: !!w.descriptionRequired })) });

let n = 0;
async function makeDevice(server, { phone = false, skew: sk = 0 } = {}) {
  const shape = phone ? android : (x) => x;
  const d = { skew: sk, lose: false, during: null, file: {} };
  const check = ({ status, data }) => { if (status >= 400 && status !== 409) throw new Error(data.error); return data; };
  const api = {
    saveSettings: async (x) => { Object.assign(d.file, clone(x)); }, notifySettingsChanged() {}, setTimerRunning() {}, setNativeTheme() {},
    getSettings: async () => clone(d.file), fetchRunningTimers: async () => [], fetchRecentEntries: async () => [],
    getSyncedSettings: async () => shape(check(await server.op('GET')).payload),
    putSyncedSettings: async (payload, base) => {
      const r = check(await server.op('PUT', { payload, base }));
      if (d.lose) throw new Error('Network error reaching the sync server');
      if (d.during) { const f = d.during; d.during = null; await f(); }
      return { accepted: r.accepted === true, payload: shape(r.payload) };
    },
    deleteSyncedSettings: async () => { await server.op('DELETE'); },
  };
  globalThis.window = { notionAPI: api };
  const { useStore } = await import(`./useStore.js?d=${++n}`);
  useStore.setState({ _syncSoon() {}, loadRunningTimers() {}, loadRecentEntries() {}, applyTheme() {}, notionAccount: { workspaceName: 'T' }, syncEnabled: true, theme: 'auto', locale: 'system', dateFormat: 'DD/MM/YYYY', timeFormat: '24h' });
  d.store = useStore;
  d.do = async (f) => { skew = d.skew; clock += 1000; await f(useStore.getState()); skew = 0; };
  d.sync = () => d.do((s) => s.syncNow());
  d.ws = () => useStore.getState().workspaces;
  return d;
}
const ws = (id, x = {}) => ({ id, name: id, timeEntriesDbId: 'db', roundingMinutes: 15, propertyMap: { timeEntryDateProp: 'Time' }, extraProps: [], presets: [], ...x });

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Every device only touches items of its own, so nothing is a conflict and nothing may be lost. */
async function run(seed, { lost = false, skews = [0, 0, 0] } = {}) {
  const r = rng(seed); const server = makeServer();
  const devs = [];
  for (let i = 0; i < 3; i++) devs.push(await makeDevice(server, { phone: i === 1, skew: skews[i] }));
  await devs[0].do((s) => s.addWorkspace(ws('shared')));
  for (const d of devs) await d.sync();
  const want = devs.map(() => ({ presets: {}, spaces: {}, scalar: null }));
  const keys = ['setTheme', 'setDateFormat', 'setTimeFormat'], fields = ['theme', 'dateFormat', 'timeFormat'];
  const vals = [['auto', 'light', 'dark'], ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'], ['24h', '12h']];
  const log = []; let c = 0;
  const edit = async (i) => {
    const d = devs[i], w = want[i], o = Math.floor(r() * 6);
    if (o === 0) { const id = `p${i}-${++c}`; w.presets[id] = id; log.push(`${i} add ${id}`); await d.do((s) => s.savePreset({ workspaceId: 'shared', presetId: id, name: id, extraValues: { A: ['x', 'y'], B: true, C: false } })); }
    if (o === 1 || o === 2) { const ids = Object.keys(w.presets); if (!ids.length) return; const id = ids[Math.floor(r() * ids.length)];
      if (o === 1) { delete w.presets[id]; log.push(`${i} del ${id}`); await d.do((s) => s.deletePreset('shared', id)); }
      else { w.presets[id] = `n${++c}`; log.push(`${i} rename ${id}`); await d.do((s) => s.savePreset({ workspaceId: 'shared', presetId: id, name: w.presets[id], extraValues: { B: true } })); } }
    if (o === 3) { const v = vals[i][Math.floor(r() * vals[i].length)]; w.scalar = v; log.push(`${i} scalar ${v}`); await d.do((s) => s[keys[i]](v)); }
    if (o === 4) { const id = `w${i}-${++c}`; w.spaces[id] = 1; log.push(`${i} addws ${id}`); await d.do((s) => s.addWorkspace(ws(id))); }
    if (o === 5) { const id = Object.keys(w.spaces)[0]; if (!id) return; delete w.spaces[id]; log.push(`${i} delws ${id}`); await d.do((s) => s.deleteWorkspace(id)); }
  };
  for (let k = 0; k < 40; k++) {
    const i = Math.floor(r() * 3), d = devs[i];
    if (r() < 0.55) await edit(i);
    else { d.lose = lost && r() < 0.3; if (r() < 0.2) d.during = () => edit(i); log.push(`${i} sync${d.lose ? ' LOST' : ''}${d.during ? ' +edit during' : ''}`); await d.sync(); d.lose = false; d.during = null; }
  }
  for (let k = 0; k < 3; k++) for (const d of devs) await d.sync();
  const puts = server.puts; for (const d of devs) await d.sync();
  const bad = [];
  if (server.puts !== puts) bad.push('still pushing');
  for (const [di, d] of devs.entries()) {
    const s = d.store.getState();
    want.forEach((w, i) => {
      if (w.scalar && s[fields[i]] !== w.scalar) bad.push(`dev${di}: ${fields[i]}=${s[fields[i]]} want ${w.scalar}`);
      const got = Object.fromEntries(d.ws().find((x) => x.id === 'shared').presets.filter((p) => p.id.startsWith(`p${i}-`)).map((p) => [p.id, p.name]));
      if (JSON.stringify(Object.entries(got).sort()) !== JSON.stringify(Object.entries(w.presets).sort())) bad.push(`dev${di}: presets of ${i} ${JSON.stringify(got)} want ${JSON.stringify(w.presets)}`);
      const sp = d.ws().map((x) => x.id).filter((x) => x.startsWith(`w${i}-`)).sort().join(); if (sp !== Object.keys(w.spaces).sort().join()) bad.push(`dev${di}: spaces of ${i} ${sp} want ${Object.keys(w.spaces)}`);
    });
  }
  return { bad, log };
}
const pre = (d, name = 'shared') => d.ws().find((x) => x.id === name)?.presets.map((p) => p.id);

test('the answer to an upload is lost: a preset deleted after it stays deleted', async () => {
  const server = makeServer(); const pc = await makeDevice(server);
  await pc.do((s) => s.addWorkspace(ws('shared'))); await pc.sync();
  await pc.do((s) => s.savePreset({ workspaceId: 'shared', presetId: 'p', name: 'Oops', extraValues: {} }));
  pc.lose = true; await pc.sync(); pc.lose = false;          // stored, answer lost
  await pc.do((s) => s.deletePreset('shared', 'p'));
  await pc.sync();
  assert.deepEqual(pre(pc), []);
});
test('the answer to an upload is lost: a setting put back after it stays so', async () => {
  const server = makeServer(); const pc = await makeDevice(server);
  await pc.do((s) => s.addWorkspace(ws('shared'))); await pc.sync();
  await pc.do((s) => s.setTheme('dark'));
  pc.lose = true; await pc.sync(); pc.lose = false;
  await pc.do((s) => s.setTheme('auto'));
  await pc.sync();
  assert.equal(pc.store.getState().theme, 'auto');
});
async function stale(server) {
  const [a, b, c] = [await makeDevice(server), await makeDevice(server, { phone: true }), await makeDevice(server)];
  await a.do((s) => s.addWorkspace(ws('shared'))); for (const d of [a, b, c]) await d.sync();   // T0; c goes offline
  await a.do((s) => s.savePreset({ workspaceId: 'shared', presetId: 'new', name: 'New', extraValues: {} })); await a.sync(); await b.sync(); // T1
  assert.deepEqual(pre(b), ['new']);
  await a.do((s) => s.deleteSyncedSettings());
  await c.sync();      // uploads T0 again
  return [a, b, c];
}
test('after deleting the synced settings, the old copy of a device that was away does not undo newer ones', async () => {
  const [, b] = await stale(makeServer()); await b.sync();
  assert.deepEqual(pre(b), ['new']);
});
test('the same, with a change that was not uploaded yet', async () => {
  const [, b] = await stale(makeServer()); await b.do((s) => s.setTheme('dark')); await b.sync();
  assert.deepEqual(pre(b), ['new']);
});
test('a name changed on the PC and a color on the phone both stay', async () => {
  const server = makeServer(); const pc = await makeDevice(server), ph = await makeDevice(server, { phone: true });
  await pc.do((s) => s.addWorkspace(ws('shared'))); await pc.sync(); await ph.sync();
  await pc.do((s) => s.updateWorkspace({ ...pc.ws()[0], name: 'Renamed' }));
  await ph.do((s) => s.updateWorkspace({ ...ph.ws()[0], color: '#ff0000' }));
  await pc.sync(); await ph.sync(); await pc.sync();
  assert.deepEqual([pc.ws()[0].name, pc.ws()[0].color], ['Renamed', '#ff0000']);
});
test('an order changed on the phone stays when the PC adds a preset', async () => {
  const server = makeServer(); const pc = await makeDevice(server), ph = await makeDevice(server, { phone: true });
  await pc.do((s) => s.addWorkspace(ws('shared', { presets: ['a', 'b', 'c'].map((id) => ({ id, name: id, pageTitle: '', extraValues: {} })) }))); await pc.sync(); await ph.sync();
  await ph.do((s) => s.movePresetUp('shared', 'c'));
  await pc.do((s) => s.savePreset({ workspaceId: 'shared', presetId: 'n', name: 'n', extraValues: {} }));
  await ph.sync(); await pc.sync(); await ph.sync();
  assert.deepEqual(pre(ph), ['a', 'c', 'b', 'n']);
});

const H = 3600e3;
for (const [name, opt] of Object.entries({
  'clean': {}, 'slow and fast clocks': { skews: [-5 * 60e3, 0, 5 * 60e3] }, 'very wrong clocks': { skews: [-48 * H, 0, 48 * H] }, 'lost answers': { lost: true },
})) test(`three devices changing things of their own lose nothing: ${name}`, async () => {
  let fails = 0, first; for (let s = 1; s <= 25; s++) { const x = await run(s, opt); if (x.bad.length) { fails++; if (!first || x.log.length < first.log.length) first = { s, ...x }; } }
  assert.equal(fails, 0, JSON.stringify(first));
});

test('synced settings deleted, then a new device that only picked a theme: the other devices keep their workspaces', async () => {
  const server = makeServer();
  const [a, b] = [await makeDevice(server), await makeDevice(server)];
  await a.do((s) => s.addWorkspace(ws('work')));
  await a.sync();
  await b.sync();
  await a.do((s) => s.deleteSyncedSettings());
  const fresh = await makeDevice(server);
  await fresh.do((s) => s.setTheme('dark'));
  await fresh.sync();
  await b.sync();
  assert.deepEqual(b.ws().map((w) => w.id), ['work']);
  await fresh.sync();
  assert.deepEqual(fresh.ws().map((w) => w.id), ['work']);
});
test('the answer to an upload is lost and the server dated it like a change made here since: that change still goes out', async () => {
  const server = makeServer(); const pc = await makeDevice(server);
  await pc.do((s) => s.addWorkspace(ws('shared'))); await pc.sync();
  await pc.do((s) => s.setTheme('dark'));
  pc.lose = true; await pc.sync(); pc.lose = false;
  await pc.do((s) => s.setTheme('light'));
  const stored = (await server.op('GET')).data.payload;
  pc.store.setState({ settingsUpdatedAt: stored.updatedAt, sentSettings: { ...stored, updatedAt: '2020-01-01T00:00:00.000Z' } });
  await pc.sync();
  assert.equal((await server.op('GET')).data.payload.theme, 'light');
});
