const { test } = require('node:test');
const assert = require('node:assert/strict');
const { presetMenuLabel } = require('./trayMenu.cjs');

test('a preset name keeps its "&" in the tray menu', () => {
  assert.equal(presetMenuLabel('R&D'), '▶ R&&D');
  assert.equal(presetMenuLabel('Q&A & more'), '▶ Q&&A && more');
});

test('a plain or missing preset name is shown as it is', () => {
  assert.equal(presetMenuLabel('Meeting'), '▶ Meeting');
  assert.equal(presetMenuLabel(undefined), '▶ ');
});
