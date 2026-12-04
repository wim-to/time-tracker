// The pure parts of the "Screenshots" run (docs/testing.md, "Screenshot run"): finding the app's
// page among the debugging targets, finding buttons and options by their visible text, and the
// report table. No Electron and no network here, so it runs under `node --test`
// (screenshots-lib.test.mjs). scripts/screenshots.mjs does the driving.

/** Lower case, one space between words: how texts are compared. */
export function normalize(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** True when `wanted` is (mode "exact"), starts (mode "start") or is inside (mode "contains") `text`. */
export function labelMatches(text, wanted, mode = 'exact') {
  const a = normalize(text);
  const b = normalize(wanted);
  if (b === '') return false;
  if (mode === 'start') return a.startsWith(b);
  if (mode === 'contains') return a.includes(b);
  return a === b;
}

/** True when the page text shows `wanted` (ignores case and line breaks). */
export const textShown = (pageText, wanted) => labelMatches(pageText, wanted, 'contains');

/**
 * The page of the app among Chromium's debugging targets (`/json/list`): the first page that
 * shows the app's own address and can be reached over a WebSocket. Other targets (the tray, service
 * workers, DevTools) are ignored. Null while the window is not there yet.
 */
export function pickPageTarget(targets, originPrefix = 'app://bundle/') {
  if (!Array.isArray(targets)) return null;
  return targets.find((t) => t && t.type === 'page' && typeof t.url === 'string' && t.url.startsWith(originPrefix) && typeof t.webSocketDebuggerUrl === 'string') || null;
}

/**
 * Runs inside the page (it is sent as text, so it may use nothing outside itself): the visible,
 * enabled button, link, tab, radio button, checkbox or select whose accessible name (aria-label,
 * title, its text, or the text of its label) is `wanted`. An exact match wins over a start match,
 * which wins over a "contains" match. Returns the element or null.
 */
export function findByLabel(doc, wanted, mode = 'exact') {
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(wanted);
  if (!want) return null;
  const elements = Array.from(doc.querySelectorAll('button, a, input, select, [role="button"], [role="radio"], [role="tab"], [role="checkbox"]'));
  const names = (el) => {
    const out = [el.getAttribute('aria-label'), el.getAttribute('title')];
    const tag = String(el.tagName || '').toLowerCase();
    if (tag !== 'input' && tag !== 'select') out.push(el.textContent);
    if (el.labels && el.labels.length) out.push(el.labels[0].textContent);
    return out.map(norm).filter(Boolean);
  };
  const usable = elements.filter((el) => !el.disabled && (!el.getClientRects || el.getClientRects().length > 0));
  const tests = mode === 'exact' ? [(n) => n === want] : mode === 'start' ? [(n) => n === want, (n) => n.startsWith(want)] : [(n) => n === want, (n) => n.startsWith(want), (n) => n.includes(want)];
  for (const test of tests) {
    const hit = usable.find((el) => names(el).some(test));
    if (hit) return hit;
  }
  return null;
}

/**
 * Runs inside the page: the setting card of Settings (a button that opens a sub-page) whose
 * title is `title`. Its summary line is not part of the match, so "Notion" finds the Notion
 * card whatever it says below. Returns the button or null.
 */
export function findCard(doc, title) {
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(title);
  if (!want) return null;
  for (const button of Array.from(doc.querySelectorAll('button'))) {
    const heading = button.querySelector('[data-card-title]');
    if (heading && !button.disabled && norm(heading.textContent) === want) return button;
  }
  return null;
}

/**
 * Runs inside the page: the select that has an option with the text `optionText`, and that
 * option's value, as { select, value }; or null. Used to choose a language or a format.
 */
export function findOption(doc, optionText) {
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(optionText);
  for (const select of Array.from(doc.querySelectorAll('select'))) {
    const option = Array.from(select.options).find((o) => norm(o.textContent) === want);
    if (option) return { select, value: option.value };
  }
  return null;
}

/** A file-name friendly version of a text. */
export const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** "03-dutch-light-search.png" */
export const shotName = (n, flow, step) => `${String(n).padStart(2, '0')}-${slug(flow)}-${slug(step)}.png`;

/**
 * Windows paints Mica behind the transparent page. A screenshot holds the page alone, so that
 * part would come out white, also in dark. This is the colour Windows shows when Mica is off.
 * @param {boolean} dark
 * @returns {{r: number, g: number, b: number, a: number}} for Emulation.setDefaultBackgroundColorOverride
 */
export const backdrop = (dark) => (dark ? { r: 32, g: 32, b: 32, a: 1 } : { r: 243, g: 243, b: 243, a: 1 });

/**
 * @param {string} text the contents of steps.jsonl: one JSON object per line
 * @returns {{status: 'OK' | 'FAIL', flow: string, step: string, detail: string, shot: string}[]}
 */
export function parseSteps(text) {
  return String(text)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const raw = JSON.parse(line);
      return { status: raw.status === 'OK' ? 'OK' : 'FAIL', flow: String(raw.flow ?? ''), step: String(raw.step ?? ''), detail: String(raw.detail ?? ''), shot: String(raw.shot ?? '') };
    });
}

/** Keeps a table cell on one line and stops "|" from starting a new column. */
const cell = (text) => text.replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|').trim();

/** The README.md of a run: a table with every step and a link to its screenshot in shots/. */
export function buildReport(steps) {
  const failed = steps.filter((s) => s.status !== 'OK').length;
  const lines = [
    '# Screenshot run results',
    '',
    steps.length === 0 ? 'No steps ran.' : `${steps.length - failed} of ${steps.length} steps passed.`,
    '',
    '| | Flow | Step | Detail | Screen |',
    '|---|---|---|---|---|',
  ];
  for (const s of steps) {
    const mark = s.status === 'OK' ? '✅' : '❌';
    const shot = s.shot ? `[${s.shot}](shots/${s.shot})` : '';
    lines.push(`| ${mark} | ${cell(s.flow)} | ${cell(s.step)} | ${cell(s.detail)} | ${shot} |`);
  }
  return lines.join('\n') + '\n';
}

/**
 * The folder where the app keeps its settings (%APPDATA%\<name> on Windows), from the environment.
 * The run refuses to start the app on a PC that already has this folder unless CI is set: it
 * would use and change the real settings.
 */
export function settingsFolder({ platform, env, home, name }) {
  if (platform === 'win32') return env.APPDATA ? `${env.APPDATA}\\${name}` : null;
  if (platform === 'darwin') return home ? `${home}/Library/Application Support/${name}` : null;
  const base = env.XDG_CONFIG_HOME || (home ? `${home}/.config` : null);
  return base ? `${base}/${name}` : null;
}
