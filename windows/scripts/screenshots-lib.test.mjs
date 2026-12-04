import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backdrop, buildReport, findByLabel, findCard, findOption, labelMatches, normalize, parseSteps, pickPageTarget, settingsFolder, shotName, slug, textShown } from './screenshots-lib.mjs';

// A tiny stand-in for the page: elements with the few properties findByLabel reads.
const el = (props) => ({ tagName: 'BUTTON', textContent: '', disabled: false, getAttribute: (name) => props.attrs?.[name] ?? null, getClientRects: () => (props.hidden ? [] : [{}]), ...props });
const doc = (...elements) => ({ querySelectorAll: () => elements });

test('normalize ignores case, extra spaces and line breaks', () => {
  assert.equal(normalize('  Meld  je\n AAN '), 'meld je aan');
  assert.equal(normalize(null), '');
});

test('labelMatches: exact, start and contains', () => {
  assert.equal(labelMatches('Zoeken (Ctrl+K)', 'zoeken (ctrl+k)'), true);
  assert.equal(labelMatches('Zoeken (Ctrl+K)', 'Zoeken'), false);
  assert.equal(labelMatches('Zoeken (Ctrl+K)', 'Zoeken', 'start'), true);
  assert.equal(labelMatches('Zoeken (Ctrl+K)', 'ctrl', 'contains'), true);
  assert.equal(labelMatches('anything', '   '), false);
});

test('textShown finds a text anywhere in the page text', () => {
  assert.equal(textShown('Verbind met Notion\nNaar instellingen', 'naar instellingen'), true);
  assert.equal(textShown('Verbind', 'Hello'), false);
});

test('pickPageTarget takes the app page and ignores everything else', () => {
  const targets = [
    { type: 'service_worker', url: 'app://bundle/sw.js', webSocketDebuggerUrl: 'ws://a' },
    { type: 'page', url: 'devtools://devtools/x', webSocketDebuggerUrl: 'ws://b' },
    { type: 'page', url: 'app://bundle/index.html?accent=1', webSocketDebuggerUrl: 'ws://c' },
  ];
  assert.equal(pickPageTarget(targets).webSocketDebuggerUrl, 'ws://c');
  assert.equal(pickPageTarget([{ type: 'page', url: 'app://bundle/index.html' }]), null);
  assert.equal(pickPageTarget([]), null);
  assert.equal(pickPageTarget(undefined), null);
});

test('findByLabel finds a button by its text or aria-label', () => {
  const skip = el({ textContent: ' Overslaan ' });
  const search = el({ textContent: '', attrs: { 'aria-label': 'Zoeken (Ctrl+K)' } });
  assert.equal(findByLabel(doc(skip, search), 'overslaan'), skip);
  assert.equal(findByLabel(doc(skip, search), 'Zoeken (Ctrl+K)'), search);
  assert.equal(findByLabel(doc(skip, search), 'Zoeken'), null);
});

test('findByLabel prefers an exact match, then a start match, then contains', () => {
  const long = el({ textContent: 'Donker thema' });
  const exact = el({ textContent: 'Donker' });
  assert.equal(findByLabel(doc(long, exact), 'Donker', 'contains'), exact);
  assert.equal(findByLabel(doc(long), 'Donker', 'start'), long);
  assert.equal(findByLabel(doc(long), 'Donker'), null);
  assert.equal(findByLabel(doc(el({ textContent: 'Mijn Donker' })), 'donker', 'contains') !== null, true);
});

test('findByLabel skips disabled and hidden elements', () => {
  const off = el({ textContent: 'Opslaan', disabled: true });
  const hidden = el({ textContent: 'Opslaan', hidden: true });
  const ok = el({ textContent: 'Opslaan' });
  assert.equal(findByLabel(doc(off, hidden, ok), 'Opslaan'), ok);
  assert.equal(findByLabel(doc(off, hidden), 'Opslaan'), null);
});

test('findByLabel uses the text of the label of a radio button, not the select options', () => {
  const radio = el({ tagName: 'INPUT', labels: [{ textContent: 'Dark' }] });
  const select = el({ tagName: 'SELECT', textContent: 'Dark Light', labels: [{ textContent: 'Language English Dutch' }] });
  assert.equal(findByLabel(doc(select, radio), 'dark'), radio);
  assert.equal(findByLabel(doc(select, radio), 'Language', 'start'), select);
});

test('findOption finds the select that has the option and the option value', () => {
  const opt = (text, value) => ({ textContent: text, value });
  const format = { options: [opt('24h', '24h'), opt('12h', '12h')] };
  const language = { options: [opt('Systeem', 'system'), opt(' English ', 'en'), opt('Nederlands', 'nl')] };
  const found = findOption({ querySelectorAll: () => [format, language] }, 'english');
  assert.equal(found.select, language);
  assert.equal(found.value, 'en');
  assert.equal(findOption({ querySelectorAll: () => [format, language] }, 'Deutsch'), null);
});

test('slug and shotName make safe file names', () => {
  assert.equal(slug('Dutch, light (narrow)'), 'dutch-light-narrow');
  assert.equal(shotName(3, 'English, dark', 'Press "Close"'), '03-english-dark-press-close.png');
  assert.equal(shotName(12, 'a', 'b'), '12-a-b.png');
});

test('parseSteps reads one step per line and treats an unknown status as a failure', () => {
  const text = [JSON.stringify({ status: 'OK', flow: 'A', step: 'B', detail: 'C', shot: '01.png' }), '', JSON.stringify({ status: 'maybe' })].join('\n');
  assert.deepEqual(parseSteps(text), [
    { status: 'OK', flow: 'A', step: 'B', detail: 'C', shot: '01.png' },
    { status: 'FAIL', flow: '', step: '', detail: '', shot: '' },
  ]);
  assert.deepEqual(parseSteps(''), []);
});

test('buildReport counts passed steps, links screenshots and keeps cells on one line', () => {
  const report = buildReport([
    { status: 'OK', flow: 'Dutch|light', step: 'Home', detail: 'one\ntwo', shot: '01-home.png' },
    { status: 'FAIL', flow: 'Dutch', step: 'Click', detail: 'no button', shot: '' },
  ]);
  assert.match(report, /1 of 2 steps passed\./);
  assert.match(report, /\| ✅ \| Dutch\\\|light \| Home \| one two \| \[01-home\.png\]\(shots\/01-home\.png\) \|/);
  assert.match(report, /\| ❌ \| Dutch \| Click \| no button \| {2}\|/);
  assert.match(buildReport([]), /No steps ran\./);
});

test('settingsFolder follows the platform', () => {
  assert.equal(settingsFolder({ platform: 'win32', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, home: 'x', name: 'Time Tracker' }), 'C:\\Users\\a\\AppData\\Roaming\\Time Tracker');
  assert.equal(settingsFolder({ platform: 'linux', env: {}, home: '/home/a', name: 'Time Tracker' }), '/home/a/.config/Time Tracker');
  assert.equal(settingsFolder({ platform: 'linux', env: { XDG_CONFIG_HOME: '/tmp/c' }, home: '/home/a', name: 'Time Tracker' }), '/tmp/c/Time Tracker');
  assert.equal(settingsFolder({ platform: 'darwin', env: {}, home: '/Users/a', name: 'Time Tracker' }), '/Users/a/Library/Application Support/Time Tracker');
  assert.equal(settingsFolder({ platform: 'win32', env: {}, home: 'x', name: 'Time Tracker' }), null);
});

test('findCard finds a setting card by its title, whatever its summary says', () => {
  const cardButton = (title, extra = {}) => ({ disabled: false, querySelector: (sel) => (sel === '[data-card-title]' && title !== null ? { textContent: title } : null), ...extra });
  const notion = cardButton(' Notion ');
  const actions = cardButton('Notion entry actions');
  const plain = cardButton(null);
  const off = cardButton('Sync', { disabled: true });
  const page = { querySelectorAll: () => [plain, actions, notion, off] };
  assert.equal(findCard(page, 'notion'), notion);
  assert.equal(findCard(page, 'Notion entry actions'), actions);
  assert.equal(findCard(page, 'Sync'), null);
  assert.equal(findCard(page, 'Workspaces'), null);
  assert.equal(findCard(page, ' '), null);
});

test('backdrop stands in for Mica: dark behind a dark page, light behind a light one', () => {
  assert.deepEqual(backdrop(true), { r: 32, g: 32, b: 32, a: 1 });
  assert.deepEqual(backdrop(false), { r: 243, g: 243, b: 243, a: 1 });
});
