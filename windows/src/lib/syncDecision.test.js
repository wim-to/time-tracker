import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBase, mergeSettings, nextStamp, sameSettings, syncDecision } from './syncDecision.js';

const T1 = '2026-10-31T10:00:00.000Z';
const T2 = '2026-10-31T11:00:00.000Z';
const T3 = '2026-10-31T12:00:00.000Z';

test('newer settings on the server are pulled', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1, hasSettings: true }, { updatedAt: T2 }), 'pull');
  assert.equal(syncDecision({ settingsUpdatedAt: null, lastSyncedUpdatedAt: null, hasSettings: false }, { updatedAt: T1 }), 'pull');
});

test('local edits made on the copy the server still has are pushed', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: T1, hasSettings: true }, { updatedAt: T1 }), 'push');
  // Deleting the last workspace is an edit like any other.
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: T1, hasSettings: false }, { updatedAt: T1 }), 'push');
  // A slow clock doesn't make an edit disappear.
  assert.equal(syncDecision({ settingsUpdatedAt: T1, lastSyncedUpdatedAt: T2, hasSettings: true }, { updatedAt: T2 }), 'push');
});

test('edits on both sides are merged, whichever is newer', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: T3, lastSyncedUpdatedAt: T1, hasSettings: true }, { updatedAt: T2 }), 'merge');
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: T1, hasSettings: true }, { updatedAt: T3 }), 'merge');
  // Never synced here, with workspaces of its own.
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: null, hasSettings: true }, { updatedAt: T1 }), 'merge');
  assert.equal(syncDecision({ settingsUpdatedAt: null, lastSyncedUpdatedAt: null, hasSettings: true }, { updatedAt: T1 }), 'merge');
});

test('a new device where only the theme or language was changed takes the synced settings', () => {
  // Its newer date used to win, and its empty workspace list wiped everyone's.
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: null, hasSettings: false }, { updatedAt: T1 }), 'pull');
});

test('an empty server gets the settings of this device', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1, hasSettings: true }, null), 'push');
  // Settings from before sync existed have no timestamp yet.
  assert.equal(syncDecision({ settingsUpdatedAt: null, lastSyncedUpdatedAt: null, hasSettings: true }, null), 'push');
});

test('a new install with nothing to share never pushes', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: null, lastSyncedUpdatedAt: null, hasSettings: false }, null), 'none');
  // Also when its theme was changed: the copy on the server may just have been deleted.
  assert.equal(syncDecision({ settingsUpdatedAt: T1, lastSyncedUpdatedAt: null, hasSettings: false }, null), 'none');
  // A device that was in step and removed its last workspace does share that.
  assert.equal(syncDecision({ settingsUpdatedAt: T2, lastSyncedUpdatedAt: T1, hasSettings: false }, null), 'push');
});

test('in step: nothing to do', () => {
  assert.equal(syncDecision({ settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1, hasSettings: true }, { updatedAt: T1 }), 'none');
});

test('a server copy with an older date than the one this device is in step with is merged, without a base', () => {
  // The copy was deleted and a device that had been away stored its old one since: taking that
  // over lost everything changed after it.
  const local = { settingsUpdatedAt: T2, lastSyncedUpdatedAt: T2, hasSettings: true, syncedSettings: settings(T2, []) };
  assert.equal(syncDecision(local, { updatedAt: T1 }), 'merge');
  assert.equal(syncDecision({ ...local, settingsUpdatedAt: T3 }, { updatedAt: T1 }), 'merge');
  assert.equal(mergeBase(local, { updatedAt: T1 }), null);
  assert.equal(mergeBase(local, { updatedAt: T3 }), local.syncedSettings);
});

// ---- mergeSettings ----

const preset = (id, name = id) => ({ id, name, pageTitle: '', extraValues: {} });
const ws = (id, extra = {}) => ({ id, name: id, presets: [], ...extra });
const settings = (updatedAt, workspaces, extra = {}) => ({ updatedAt, workspaces, theme: 'auto', locale: 'system', ...extra });

test('a merge keeps what each side changed since they were last in step', () => {
  const base = settings(T1, [ws('a'), ws('b')]);
  const local = settings(T3, [ws('a', { name: 'A here' }), ws('b')], { theme: 'dark' });
  const remote = settings(T2, [ws('a'), ws('b', { name: 'B there', presets: [preset('p')] }), ws('c')], { locale: 'nl' });
  const merged = mergeSettings(base, local, remote);
  assert.deepEqual(merged.workspaces, [ws('a', { name: 'A here' }), ws('b', { name: 'B there', presets: [preset('p')] }), ws('c')]);
  assert.equal(merged.theme, 'dark');
  assert.equal(merged.locale, 'nl');
});

test('presets added on both sides to the same workspace are all kept', () => {
  const base = settings(T1, [ws('a', { presets: [preset('p1')] })]);
  const local = settings(T3, [ws('a', { presets: [preset('p1'), preset('p2')] })]);
  const remote = settings(T2, [ws('a', { presets: [preset('p1'), preset('p3')] })]);
  assert.deepEqual(mergeSettings(base, local, remote).workspaces[0].presets.map((p) => p.id), ['p1', 'p2', 'p3']);
});

test('what one side deleted stays deleted, unless the other side changed it', () => {
  const base = settings(T1, [ws('a'), ws('b'), ws('c')]);
  const local = settings(T3, [ws('a')]);
  const remote = settings(T2, [ws('a'), ws('b'), ws('c', { name: 'C changed' })]);
  assert.deepEqual(mergeSettings(base, local, remote).workspaces.map((w) => w.id), ['a', 'c']);
  assert.deepEqual(mergeSettings(base, remote, local).workspaces.map((w) => w.id), ['a', 'c']);
});

test('the same thing changed on both sides: the newer change wins', () => {
  const base = settings(T1, [ws('a')]);
  const older = settings(T2, [ws('a', { name: 'Older' })], { theme: 'light' });
  const newer = settings(T3, [ws('a', { name: 'Newer' })], { theme: 'dark' });
  for (const merged of [mergeSettings(base, older, newer), mergeSettings(base, newer, older)]) {
    assert.equal(merged.workspaces[0].name, 'Newer');
    assert.equal(merged.theme, 'dark');
  }
});

test('without a copy from when they were last in step, nothing is dropped', () => {
  const local = settings(T3, [ws('a', { presets: [preset('p1')] }), ws('mine')]);
  const remote = settings(T2, [ws('theirs'), ws('a', { presets: [preset('p2')] })]);
  const merged = mergeSettings(null, local, remote);
  assert.deepEqual(merged.workspaces.map((w) => w.id), ['a', 'mine', 'theirs']);
  assert.deepEqual(merged.workspaces[0].presets.map((p) => p.id), ['p1', 'p2']);
});

test('a new order of the workspaces survives a merge', () => {
  const base = settings(T1, [ws('a'), ws('b')]);
  const local = settings(T3, [ws('a', { name: 'A here' }), ws('b')]);
  const remote = settings(T2, [ws('b'), ws('a')]);
  assert.deepEqual(mergeSettings(base, local, remote).workspaces.map((w) => w.name), ['b', 'A here']);
});

test('a setting the other side does not know (an older app) is not lost', () => {
  const merged = mergeSettings(null, settings(T2, [], { timeFormat: '12h' }), settings(T3, []));
  assert.equal(merged.timeFormat, '12h');
});

test('an app writing the same workspace a little differently is not a change', () => {
  const base = settings(T1, [ws('a')]);
  const local = settings(T2, [ws('a', { name: 'Renamed here' })]);
  // The other app only changed the theme, but writes every field out.
  const remote = settings(T3, [ws('a', { color: '', descriptionRequired: false, extraProps: [] })], { theme: 'dark' });
  const merged = mergeSettings(base, local, remote);
  assert.equal(merged.workspaces[0].name, 'Renamed here');
  assert.equal(merged.theme, 'dark');
});

test('settings that only passed through the phone do not win from a change made here', () => {
  const values = (extraValues) => [{ id: 'p', name: 'Support', pageTitle: '', extraValues }];
  // As this app writes them, and as the Android app writes the same ones.
  const pc = { extraProps: [{ name: 'Tags', type: 'multi_select' }, { name: 'Note' }], roundingMinutes: 15, roundingEnabled: true,
    presets: values({ Tags: ['a', 'b'], Billable: true, Free: false, Count: 3, Note: 'x' }) };
  const phone = { extraProps: [{ name: 'Tags', type: 'multi_select' }, { name: 'Note', type: 'rich_text' }], roundingMinutes: 15, color: null,
    presets: values({ Tags: 'a,b', Billable: 'true', Free: 'false', Count: '3', Note: 'x' }) };
  const base = settings(T1, [ws('a', pc)]);
  const remote = settings(T3, [ws('a', phone)], { theme: 'dark' });
  const edited = { ...pc, presets: values({ Tags: ['a', 'c'], Billable: false, Free: false, Count: 4, Note: 'x' }) };
  const merged = mergeSettings(base, settings(T2, [ws('a', edited)]), remote);
  assert.deepEqual(merged.workspaces[0].presets, edited.presets);
  assert.equal(merged.theme, 'dark');
  assert.equal(sameSettings(base, settings(T3, [ws('a', phone)])), true);
  // Real changes are still seen.
  assert.equal(sameSettings(base, settings(T1, [ws('a', edited)])), false);
  assert.equal(sameSettings(base, settings(T1, [ws('a', { ...phone, extraProps: [{ name: 'Tags', type: 'select' }, { name: 'Note' }] })])), false);
});

test('sameSettings ignores the date and the order of fields', () => {
  assert.equal(sameSettings({ updatedAt: T1, workspaces: [{ id: 'a', name: 'A' }], theme: 'dark' }, { theme: 'dark', workspaces: [{ name: 'A', id: 'a' }], updatedAt: T2 }), true);
  assert.equal(sameSettings(settings(T1, [ws('a')]), settings(T1, [ws('b')])), false);
});

// ---- nextStamp ----

test('a new date is always later than the ones it follows', () => {
  const now = Date.parse(T2);
  assert.equal(nextStamp(now, T1, null), T2);
  // This device's clock is a few minutes slow.
  assert.equal(nextStamp(now, T1, '2026-10-31T11:05:00.000Z'), '2026-10-31T11:05:00.001Z');
});

test('a date far in the future is not followed: the server refuses those', () => {
  assert.equal(nextStamp(Date.parse(T2), '2031-01-01T00:00:00.000Z', 'nonsense'), T2);
});

test('the name, color, rounding and required description of a workspace merge separately, its database as one', () => {
  const w = { ...ws('a'), timeEntriesDbId: 'db', propertyMap: { d: 'Date' }, color: '#111111', roundingMinutes: 15 };
  const base = settings(T1, [w]);
  const local = settings(T3, [{ ...w, name: 'Here', timeEntriesDbId: 'db2', propertyMap: { d: 'When' } }]);
  const { color: _dropped, ...withoutColor } = w;
  const remote = settings(T2, [{ ...withoutColor, roundingMinutes: 5, descriptionRequired: true }]);
  assert.deepEqual(mergeSettings(base, local, remote).workspaces, [
    { id: 'a', name: 'Here', timeEntriesDbId: 'db2', propertyMap: { d: 'When' }, roundingMinutes: 5, descriptionRequired: true, presets: [] },
  ]);
});

test('an order changed on one side stays when the other side added or deleted something', () => {
  const base = settings(T1, [ws('a', { presets: ['p1', 'p2', 'p3'].map((id) => preset(id)) })]);
  const ordered = (updatedAt, ids) => settings(updatedAt, [ws('a', { presets: ids.map((id) => preset(id)) })]);
  const ids = (local, remote) => mergeSettings(base, local, remote).workspaces[0].presets.map((p) => p.id);
  assert.deepEqual(ids(ordered(T3, ['p1', 'p2', 'p3', 'p4']), ordered(T2, ['p3', 'p1', 'p2'])), ['p3', 'p1', 'p2', 'p4']);
  assert.deepEqual(ids(ordered(T2, ['p3', 'p1', 'p2']), ordered(T3, ['p1', 'p3'])), ['p3', 'p1']);
});

test('what was uploaded without an answer is not taken for a change by another device', () => {
  const base = settings(T1, [ws('a', { presets: [preset('p1')] })]);
  // Uploaded: a new preset, a name and a theme. All three were undone here since.
  const sent = settings(T2, [ws('a', { name: 'Sent', presets: [preset('p1'), preset('p2')] })], { theme: 'dark' });
  const local = settings(T2, [ws('a', { presets: [preset('p1')] })]);
  // Another device took it over and added one of its own.
  const remote = settings(T3, [ws('a', { name: 'Sent', presets: [preset('p1'), preset('p2'), preset('p3')] })], { theme: 'dark', locale: 'nl' });
  const merged = mergeSettings(base, local, remote, sent);
  assert.deepEqual(merged.workspaces, [ws('a', { presets: [preset('p1'), preset('p3')] })]);
  assert.equal(merged.theme, 'auto');
  assert.equal(merged.locale, 'nl');
  // It never arrived: the usual merge.
  const other = settings(T3, [ws('a', { presets: [preset('p1'), preset('p3')] })], { locale: 'nl' });
  const [kept] = mergeSettings(base, sent, other, sent).workspaces;
  assert.equal(kept.name, 'Sent');
  assert.deepEqual(kept.presets.map((p) => p.id).sort(), ['p1', 'p2', 'p3']);
});
