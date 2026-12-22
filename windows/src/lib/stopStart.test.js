import test from 'node:test';
import assert from 'node:assert/strict';
import { alreadyStopped, startForStop } from './stopStart.js';

const local = new Date(2026, 11, 4, 9, 7, 40);

test('a start changed in Notion or on another device is the one a stop writes', () => {
  const changed = new Date(2026, 11, 4, 8, 30, 0);
  assert.equal(startForStop(local, changed.toISOString()).getTime(), changed.getTime());
});

test('an unchanged start keeps the local one, seconds included', () => {
  // Notion holds the start without seconds; taking that copy would round differently.
  const sameMinute = new Date(2026, 11, 4, 9, 7, 0);
  assert.equal(startForStop(local, sameMinute.toISOString()), local);
});

test('a start Notion cannot give keeps the local one', () => {
  assert.equal(startForStop(local, null), local);
  assert.equal(startForStop(local, undefined), local);
  assert.equal(startForStop(local, ''), local);
  assert.equal(startForStop(local, 'not a date'), local);
  // A date without a time can't be a timer's start.
  assert.equal(startForStop(local, '2026-12-04'), local);
});

test('an entry with an end time that is not running any more was stopped elsewhere', () => {
  const map = { timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusRunning: 'Running' };
  const page = (end, status) => ({ Date: { date: { start: '2026-12-04T09:00:00.000Z', end } }, Status: status });
  const end = '2026-12-04T10:00:00.000Z';
  assert.equal(alreadyStopped(page(end, { status: { name: 'Done' } }), map), true);
  assert.equal(alreadyStopped(page(end, { select: { name: 'Done' } }), map), true);
  // Without a status column only the end time tells.
  assert.equal(alreadyStopped(page(end, undefined), { timeEntryDateProp: 'Date' }), true);
  // Still running: stopping it is what sets the right end.
  assert.equal(alreadyStopped(page(end, { status: { name: 'Running' } }), map), false);
  assert.equal(alreadyStopped(page(null, { status: { name: 'Done' } }), map), false);
  assert.equal(alreadyStopped(null, map), false);
  assert.equal(alreadyStopped({}, map), false);
  assert.equal(alreadyStopped(page(end, null), null), false);
});
