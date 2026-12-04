import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_PAGES, escapeGoesBack, hubSummaries, languageName, settingsBack, settingsPage } from './settingsPages.js';
import en from '../locales/en-GB.js';
import nl from '../locales/nl-BE.js';
import de from '../locales/de.js';
import fr from '../locales/fr.js';
import es from '../locales/es.js';
import it from '../locales/it.js';

const t = (key) => en[key] ?? key;
const base = {
  notionAccount: { workspaceName: 'My workspace' },
  workspaces: [{ name: 'Client work' }, { name: 'Admin' }, { name: 'Study' }],
  showNotionLink: true,
  showArchiveAction: true,
  theme: 'auto',
  locale: 'system',
  resolvedLocale: 'en-GB',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  syncEnabled: true,
};

test('settingsPage keeps known sub-pages and sends anything else to the hub', () => {
  for (const page of SETTINGS_PAGES) assert.equal(settingsPage(page), page);
  assert.equal(settingsPage('nope'), null);
  assert.equal(settingsPage(undefined), null);
});

test('Back on a sub-page returns to the hub, Back on the hub returns to the timer', () => {
  assert.deepEqual(settingsBack('appearance'), { view: 'settings', page: null });
  assert.deepEqual(settingsBack(null), { view: 'timer', page: null });
  assert.deepEqual(settingsBack('unknown'), { view: 'timer', page: null });
});

test('Escape acts as Back only when nothing else needs it', () => {
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'BUTTON' }), true);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'BODY' }), true);
  assert.equal(escapeGoesBack({ key: 'Enter', targetTag: 'BUTTON' }), false);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'SELECT' }), false);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'input' }), false);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'TEXTAREA' }), false);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'BUTTON', overlayOpen: true }), false);
  assert.equal(escapeGoesBack({ key: 'Escape', targetTag: 'BUTTON', modified: true }), false);
});

test('languageName gives the language its own name', () => {
  assert.equal(languageName('nl-BE'), 'Nederlands');
  assert.equal(languageName('xx'), 'xx');
  assert.equal(languageName(null), '');
});

test('hub summaries describe the current settings', () => {
  assert.deepEqual(hubSummaries(base, t), {
    notion: 'Signed in to My workspace',
    workspaces: 'Client work, Admin, Study',
    entryActions: 'Open in Notion link, archive',
    appearance: 'System, English, DD/MM/YYYY, 24-hour',
    sync: 'On for this device',
  });
});

test('hub summaries when signed out and nothing is set up', () => {
  const s = hubSummaries({ ...base, notionAccount: null, workspaces: [], showNotionLink: false, showArchiveAction: false }, t);
  assert.equal(s.notion, 'Not signed in');
  assert.equal(s.workspaces, 'No workspaces yet.');
  assert.equal(s.entryActions, 'Off');
  assert.equal(s.sync, 'Not signed in');
});

test('hub summaries follow each setting', () => {
  assert.equal(hubSummaries({ ...base, showNotionLink: false }, t).entryActions, 'Archive');
  assert.equal(hubSummaries({ ...base, showArchiveAction: false }, t).entryActions, 'Open in Notion link');
  assert.equal(hubSummaries({ ...base, syncEnabled: false }, t).sync, 'Off for this device');
  assert.equal(hubSummaries({ ...base, notionAccount: {} }, t).notion, 'Signed in to Notion');
  assert.equal(
    hubSummaries({ ...base, theme: 'dark', locale: 'nl-BE', dateFormat: 'YYYY-MM-DD', timeFormat: '12h' }, t).appearance,
    'Dark, Nederlands, YYYY-MM-DD, 12-hour (AM/PM)'
  );
  // A theme value this version does not know falls back to following the device.
  assert.equal(hubSummaries({ ...base, theme: 'sepia' }, t).appearance.startsWith('System, '), true);
});

test('every language has every string, and none uses an em dash', () => {
  const keys = Object.keys(en).sort();
  for (const [name, strings] of Object.entries({ nl, de, fr, es, it })) {
    assert.deepEqual(Object.keys(strings).sort(), keys, `${name} has other keys than English`);
  }
  for (const [name, strings] of Object.entries({ en, nl, de, fr, es, it })) {
    for (const [key, value] of Object.entries(strings)) {
      assert.equal(value.includes('—'), false, `${name}.${key} has an em dash`);
    }
  }
});

test('following the device is called "System" in every language (shared wording)', () => {
  assert.deepEqual(
    [en, nl, de, fr, es, it].map((l) => l.theme_auto),
    ['System', 'Systeem', 'System', 'Système', 'Sistema', 'Sistema']
  );
});
