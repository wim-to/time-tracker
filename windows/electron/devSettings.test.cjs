const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NOTION_API_URL, notionBaseUrl, devServerUrl } = require('./devSettings.cjs');

const env = { NOTION_API_BASE_URL: 'http://localhost:4010/v1', VITE_DEV_SERVER_URL: 'http://localhost:5173' };

test('an installed app ignores the development settings', () => {
  assert.equal(notionBaseUrl({ isPackaged: true, env }), NOTION_API_URL);
  assert.equal(devServerUrl({ isPackaged: true, env }), null);
});

test('the app run from source uses them', () => {
  assert.equal(notionBaseUrl({ isPackaged: false, env }), 'http://localhost:4010/v1');
  assert.equal(devServerUrl({ isPackaged: false, env }), 'http://localhost:5173');
});

test('without the variables the app talks to Notion and loads its own files', () => {
  assert.equal(notionBaseUrl({ isPackaged: false, env: {} }), NOTION_API_URL);
  assert.equal(devServerUrl({ isPackaged: false, env: {} }), null);
  assert.equal(notionBaseUrl({ isPackaged: false, env: { NOTION_API_BASE_URL: '' } }), NOTION_API_URL);
});

test('when it is unknown whether the app is installed, the settings are ignored', () => {
  assert.equal(notionBaseUrl({ env }), NOTION_API_URL);
  assert.equal(devServerUrl({ env }), null);
});
