import test from 'node:test';
import assert from 'node:assert/strict';
import { fallbackDescription, isFallbackDescription, formatDateStr, addDays, nearestTime, parseNotionDate } from './format.js';

const jun11 = new Date(2026, 5, 11, 14, 30);

test('fallbackDescription uses the configured date format', () => {
  assert.equal(fallbackDescription(jun11, 'DD/MM/YYYY'), '11/06/2026');
  assert.equal(fallbackDescription(jun11, 'MM/DD/YYYY'), '06/11/2026');
  assert.equal(fallbackDescription(jun11, 'YYYY-MM-DD'), '2026-06-11');
});

test('fallbackDescription defaults to DD/MM/YYYY', () => {
  assert.equal(fallbackDescription(jun11), formatDateStr(jun11, 'DD/MM/YYYY'));
});

test('isFallbackDescription recognises a generated title', () => {
  assert.equal(isFallbackDescription('11/06/2026', jun11, 'DD/MM/YYYY'), true);
  assert.equal(isFallbackDescription('  11/06/2026 ', jun11, 'DD/MM/YYYY'), true);
});

test('isFallbackDescription recognises titles written in another date format', () => {
  assert.equal(isFallbackDescription('2026-06-11', jun11, 'DD/MM/YYYY'), true);
  assert.equal(isFallbackDescription('06/11/2026', jun11, 'YYYY-MM-DD'), true);
});

test('isFallbackDescription leaves real descriptions alone', () => {
  assert.equal(isFallbackDescription('Client meeting', jun11, 'DD/MM/YYYY'), false);
  assert.equal(isFallbackDescription('', jun11, 'DD/MM/YYYY'), false);
  // A date, but not this entry's start date.
  assert.equal(isFallbackDescription('12/06/2026', jun11, 'DD/MM/YYYY'), false);
});

test('addDays keeps the clock time across days, months and a change of the clocks', () => {
  const next = addDays(new Date(2026, 0, 31, 23, 45), 1);
  assert.deepEqual([next.getFullYear(), next.getMonth(), next.getDate(), next.getHours(), next.getMinutes()], [2026, 1, 1, 23, 45]);
  const previous = addDays(new Date(2026, 2, 1, 8, 5), -1);
  assert.deepEqual([previous.getMonth(), previous.getDate(), previous.getHours(), previous.getMinutes()], [1, 28, 8, 5]);
  // Whatever the time zone of the machine running this: the last weekends of March and
  // October are when Europe's clocks change, and the time of day must stay the same.
  for (const [month, day] of [[2, 28], [2, 29], [9, 24], [9, 25]]) {
    const moved = addDays(new Date(2026, month, day, 9, 30), 1);
    assert.deepEqual([moved.getDate(), moved.getHours(), moved.getMinutes()], [day + 1, 9, 30]);
  }
  // The date passed in is left alone.
  const original = new Date(2026, 5, 11, 14, 30);
  addDays(original, 3);
  assert.equal(original.getDate(), 11);
});

test('a changed start lands on the day around midnight that is meant', () => {
  const at = (day, hours, minutes) => new Date(2026, 5, day, hours, minutes);
  const cases = [
    // Same day, also far away: 21:30 of a timer that started at 9:00.
    [at(11, 9, 0), '08:30', at(11, 8, 30)],
    [at(11, 9, 0), '21:30', at(11, 21, 30)],
    // Over midnight, both ways.
    [at(11, 23, 50), '00:10', at(12, 0, 10)],
    [at(12, 0, 10), '23:50', at(11, 23, 50)],
    [at(11, 23, 50), '23:20', at(11, 23, 20)],
  ];
  for (const [start, typed, expected] of cases) assert.deepEqual(nearestTime(start, typed), expected, `${start} ${typed}`);
});

test('a date without a time is that day here, not in UTC', () => {
  assert.equal(parseNotionDate('2026-12-22').getTime(), new Date(2026, 11, 22).getTime());
  assert.equal(parseNotionDate('2026-12-22T09:30:00.000+01:00').toISOString(), '2026-12-22T08:30:00.000Z');
});
