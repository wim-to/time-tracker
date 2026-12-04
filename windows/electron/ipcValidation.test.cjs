const { test } = require('node:test');
const assert = require('node:assert/strict');
const v = require('./ipcValidation.cjs');
const { PROTECTED_FIELDS } = require('./notionTokens.cjs');

const ID = '1f0e2d3c-4b5a-6978-8695-a4b3c2d1e0f9';
const invalid = { message: /^Invalid request/ };

test('a Notion id is 32 hex characters, with or without dashes', () => {
  assert.equal(v.isNotionId(ID), true);
  assert.equal(v.isNotionId(ID.replace(/-/g, '')), true);
  assert.equal(v.isNotionId(ID.toUpperCase()), true);
  for (const bad of ['', 'abc', `${ID}0`, `${ID}/../users`, `${ID}?x=1`, ID.replace('1', 'g'), null, undefined, 42, {}, [ID]]) {
    assert.equal(v.isNotionId(bad), false, String(bad));
  }
  assert.equal(v.notionId(ID), ID);
  assert.throws(() => v.notionId('../users'), invalid);
});

test('settings keys: the sign-in fields cannot be written, not even through a dotted path', () => {
  for (const key of ['workspaces', 'activeTimer', 'theme', 'settingsUpdatedAt']) {
    assert.equal(v.isWritableSettingsKey(key, PROTECTED_FIELDS), true, key);
  }
  for (const key of [
    'notionAuth',
    'notionAuthEncrypted',
    'apiKey',
    'notionAuth.accessToken',
    'notionAuthEncrypted.x',
    'notionAuth.',
    'apiKeyEncrypted.a.b',
  ]) {
    assert.equal(v.isWritableSettingsKey(key, PROTECTED_FIELDS), false, key);
  }
  for (const key of ['', null, undefined, 3, {}, ['notionAuth']]) {
    assert.equal(v.isWritableSettingsKey(key, PROTECTED_FIELDS), false, String(key));
  }
});

test('timer state: null and other odd values read as "not running" instead of throwing', () => {
  assert.deepEqual(v.timerState(null), { running: false, color: null });
  assert.deepEqual(v.timerState(undefined), { running: false, color: null });
  assert.deepEqual(v.timerState('yes'), { running: false, color: null });
  assert.deepEqual(v.timerState([true]), { running: false, color: null });
  assert.deepEqual(v.timerState(true), { running: true, color: null });
  assert.deepEqual(v.timerState({ running: true, color: '#E53935' }), { running: true, color: '#E53935' });
  assert.deepEqual(v.timerState({ running: true, color: null }), { running: true, color: null });
  assert.deepEqual(v.timerState({ running: true, color: { length: 7 } }), { running: true, color: null });
  assert.deepEqual(v.timerState({ running: 'no', color: 'red' }), { running: false, color: null });
});

test('theme, switches and objects are checked by type', () => {
  assert.equal(v.isTheme('dark'), true);
  assert.equal(v.isTheme('constructor'), false);
  assert.equal(v.isTheme(null), false);
  assert.equal(v.boolean(false, 'switch'), false);
  assert.throws(() => v.boolean('true', 'switch'), invalid);
  assert.deepEqual(v.plainObject({ a: 1 }, 'x'), { a: 1 });
  for (const bad of [null, [], 'x', 1]) assert.throws(() => v.plainObject(bad, 'x'), invalid);
});

const props = {
  timeEntryTitleProp: 'Name',
  timeEntryDateProp: 'Time',
  timeEntryStatusProp: 'Status',
  timeEntryStatusRunning: 'Running',
  timeEntryStatusDone: 'Done',
  timeEntryRelationProp: '',
};

test('starting an entry: the app\'s own request passes, a malformed one is refused', () => {
  const ok = { dbId: ID, title: 'Work', startISO: '2026-06-11T09:00:00.000+02:00', projectId: null, props, extra: {} };
  assert.equal(v.createTimeEntryParams(ok), ok);
  assert.equal(v.createTimeEntryParams({ ...ok, projectId: ID, extra: undefined }).projectId, ID);
  for (const bad of [
    null,
    { ...ok, dbId: 'x/../y' },
    { ...ok, title: 5 },
    { ...ok, startISO: '' },
    { ...ok, projectId: 'not-an-id' },
    { ...ok, props: null },
    { ...ok, props: { ...props, timeEntryStatusProp: { a: 1 } } },
    { ...ok, extra: 'x' },
  ]) {
    assert.throws(() => v.createTimeEntryParams(bad), invalid);
  }
});

test('stopping an entry and the status queries are checked the same way', () => {
  const ok = { pageId: ID, startISO: 'a', endISO: 'b', props };
  assert.equal(v.stopTimeEntryParams(ok), ok);
  assert.throws(() => v.stopTimeEntryParams({ ...ok, pageId: 'p1' }), invalid);
  assert.throws(() => v.stopTimeEntryParams({ ...ok, endISO: null }), invalid);
  assert.throws(() => v.stopTimeEntryParams({ ...ok, props: {} }), invalid);

  assert.deepEqual(v.statusQueryArgs(ID, 'Status', 'Running', 'Time'), [ID, 'Status', 'Running', 'Time']);
  assert.deepEqual(v.statusQueryArgs(ID, 'Status', 'Running', ''), [ID, 'Status', 'Running', undefined]);
  assert.deepEqual(v.statusQueryArgs(ID, 'Status', 'Running'), [ID, 'Status', 'Running', undefined]);
  assert.throws(() => v.statusQueryArgs('db', 'Status', 'Running'), invalid);
  assert.throws(() => v.statusQueryArgs(ID, {}, 'Running'), invalid);
  assert.throws(() => v.statusQueryArgs(ID, 'Status', 'Running', 7), invalid);
});
