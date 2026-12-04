import test from 'node:test';
import assert from 'node:assert/strict';
import { startForStop } from './stopStart.js';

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
