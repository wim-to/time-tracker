// The "Screenshots" run (docs/testing.md, "Screenshot run"): starts the real app, walks through the
// screens that need no sign-in and saves a screenshot of every step into <folder>/shots/, with the
// result of each step in <folder>/steps.jsonl and a table in <folder>/README.md.
//
//   npm run screenshots                 (builds the app first, then runs this)
//   node scripts/screenshots.mjs [folder]   (folder defaults to screenshots-out)
//
// No extra dependency: the app is started with Chromium's --remote-debugging-port and driven over
// the Chrome DevTools Protocol with Node's built-in fetch and WebSocket (Node 22 or newer). The
// logic that can be tested without a window is in screenshots-lib.mjs.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backdrop, buildReport, findByLabel, findCard, findOption, parseSteps, pickPageTarget, settingsFolder, shotName, textShown } from './screenshots-lib.mjs';

const APP_DIR = resolve(import.meta.dirname, '..');
const OUT = resolve(process.argv[2] || 'screenshots-out');
const SHOTS = join(OUT, 'shots');
const PORT = 9222;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---- Chrome DevTools Protocol, over Node's built-in WebSocket ----

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.next = 1;
    this.pending = new Map();
    this.events = [];
    socket.addEventListener('message', (message) => {
      const data = JSON.parse(String(message.data));
      if (data.id && this.pending.has(data.id)) {
        const { resolve: done, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(`${data.error.message}`));
        else done(data.result);
      } else if (data.method) this.events.push(data);
    });
  }
  static connect(url) {
    return new Promise((done, reject) => {
      const socket = new WebSocket(url);
      socket.addEventListener('open', () => done(new Cdp(socket)));
      socket.addEventListener('error', () => reject(new Error('Could not connect to the app over the debugging port')));
    });
  }
  send(method, params = {}) {
    const id = this.next++;
    return new Promise((done, reject) => {
      this.pending.set(id, { resolve: done, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
}

// ---- Starting the app ----

let app = null;
let cdp = null;

async function startApp() {
  const electron = createRequire(import.meta.url)('electron');
  // The app keeps its settings in <appData>/Time Tracker and sets that folder itself, so --user-data-dir
  // would not help. On Linux the folder is moved to a temporary one with XDG_CONFIG_HOME; on Windows
  // it is the real one, which is fine on a CI machine but not on a PC that has the app.
  const own = settingsFolder({ platform: process.platform, env: process.env, home: homedir(), name: 'Time Tracker' });
  if (process.platform !== 'linux' && !process.env.CI && own && existsSync(own)) {
    throw new Error(`${own} exists: this run would use and change your real settings. It is meant for CI (set CI=1 to run it anyway).`);
  }
  const env = { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'screenshots-config-')) };
  // The app must load its built files (dist/), not a dev server, and run as an app, not as Node.js.
  delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const log = openSync(join(OUT, 'app.log'), 'w');
  const args = ['.', `--remote-debugging-port=${PORT}`, '--lang=en-US'];
  // Linux containers run as root, where Chromium's sandbox cannot start. Windows keeps the sandbox.
  if (process.platform === 'linux') args.push('--no-sandbox');
  app = spawn(electron, args, { cwd: APP_DIR, env, stdio: ['ignore', log, log] });
  let exited = null;
  app.on('exit', (code) => (exited = code ?? 'signal'));

  let target = null;
  for (let i = 0; i < 150 && !target; i++) {
    if (exited !== null) throw new Error(`The app stopped at start-up (exit ${exited}), see app.log`);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = pickPageTarget(list);
    } catch {
      // The debugging port is not open yet.
    }
    if (!target) await sleep(400);
  }
  if (!target) throw new Error('The app window did not show up within a minute');
  cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  // Windows may be in dark mode on the machine that runs this: start from light, the way the app looks by default.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
}

async function stopApp() {
  if (cdp) {
    // The app closes the connection instead of answering, so don't wait for an answer.
    await Promise.race([cdp.send('Browser.close').catch(() => {}), sleep(2000)]);
  }
  await sleep(500);
  if (app && app.exitCode === null) app.kill();
}

// ---- Driving the page ----

/** Runs an expression in the page and returns its value. */
async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

/** An expression that calls one of the functions of screenshots-lib.mjs inside the page. */
const inPage = (fn, ...args) => `(${fn.toString()})(document, ${args.map((a) => JSON.stringify(a)).join(', ')})`;

async function waitFor(what, check, seconds = 10) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    let value = false;
    try {
      value = await check();
    } catch {
      // The page is busy (for instance reloading); try again.
    }
    if (value) return;
    if (Date.now() > until) throw new Error(`Timed out after ${seconds} s waiting for ${what}`);
    await sleep(200);
  }
}

const pageText = () => evaluate('document.body.innerText');
const waitText = (text, seconds) => waitFor(`the text "${text}"`, async () => textShown(await pageText(), text), seconds);

async function click(label, mode = 'exact') {
  await waitFor(`a button "${label}"`, () => evaluate(`(() => { const el = ${inPage(findByLabel, label, mode)}; if (!el) return false; el.click(); return true; })()`));
}

/** Chooses the option with this text in whichever drop-down list has it. */
async function choose(optionText) {
  const script = `(() => { const hit = ${inPage(findOption, optionText)}; if (!hit) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(hit.select, hit.value);
    hit.select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
  await waitFor(`an option "${optionText}"`, () => evaluate(script));
}

/** The size the page is laid out for, whatever the machine's screen is. */
async function viewport(width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
}

// ---- Steps, screenshots and the report ----

const failures = [];
let shotCount = 0;

/** Runs one check, saves a screenshot either way and records the result; the walk goes on after a failure. */
async function step(flow, name, detail, check) {
  let status = 'OK';
  let shown = detail;
  try {
    await check();
  } catch (error) {
    status = 'FAIL';
    shown = String(error instanceof Error ? error.message : error).split('\n')[0];
    failures.push(`${flow}: ${name}: ${shown}`);
  }
  await sleep(250);
  shotCount += 1;
  const shot = shotName(shotCount, flow, name);
  try {
    // What Windows would paint behind the transparent (Mica) parts of the page: see backdrop().
    const dark = await evaluate("matchMedia('(prefers-color-scheme: dark)').matches");
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: backdrop(dark === true) });
  } catch {
    // An older Chromium without this command: the picture is still taken, on white.
  }
  try {
    const picture = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, shot), Buffer.from(picture.data, 'base64'));
  } catch (error) {
    status = 'FAIL';
    shown = `no screenshot: ${error.message}`;
    failures.push(`${flow}: ${name}: ${shown}`);
  }
  appendFileSync(join(OUT, 'steps.jsonl'), JSON.stringify({ status, flow, step: name, detail: shown, shot }) + '\n');
  console.log(`${status === 'OK' ? 'ok  ' : 'FAIL'} ${flow}: ${name}${status === 'OK' ? '' : `: ${shown}`}`);
}

// ---- The walk through Time Tracker (what is on screen without signing in) ----
// A fresh settings folder: signed out, which makes the app open Settings first: a hub of cards,
// five of which open a sub-page; Back on the hub shows the set-up screen. English (the machine's
// language), light. The window is a fixed 340 x 620 widget, so there is no narrow or wide variant.
// Signing in to Notion (a button on the Notion page opens the browser) is never clicked, so the
// timer, workspaces and entries are not covered.

/** Opens the sub-page of the setting card with this title. */
async function openCard(title) {
  await waitFor(`a setting card "${title}"`, () => evaluate(`(() => { const el = ${inPage(findCard, title)}; if (!el) return false; el.click(); return true; })()`));
}

/** Clicks a switch and returns whether it changed: [before, after]. The app saves the setting first, so the switch is read a moment later. */
const toggle = (label, mode) =>
  evaluate(`(async () => { const el = ${inPage(findByLabel, label, mode)}; if (!el || el.getAttribute('role') !== 'switch') return null;
    const before = el.getAttribute('aria-checked'); el.click();
    await new Promise((done) => setTimeout(done, 500)); return [before, el.getAttribute('aria-checked')]; })()`);

/** Presses a key, the way the keyboard does. */
async function press(key) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : 0 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : 0 });
  await sleep(200);
}

const rootClass = (name) => evaluate(`document.documentElement.classList.contains(${JSON.stringify(name)})`);
/** The text of the page's heading: "Settings" on the hub, the page's name on a sub-page. */
const heading = () => evaluate("(document.querySelector('h1') || {}).textContent || ''");
const waitHeading = (text) => waitFor(`the heading "${text}"`, async () => (await heading()).trim() === text);

async function walk() {
  await viewport(340, 620);
  await waitFor('the first screen', async () => (await pageText()).trim() !== '', 30);

  let flow = 'English, light';
  await step(flow, 'First start: Settings hub', 'Signed out, the app opens Settings: cards for Notion, Workspaces, Notion entry actions, Appearance and Sync, each with its current value, then "Windows" with two switches', async () => {
    await waitHeading('Settings');
    await waitText('Not signed in');
    await waitText('No workspaces yet.');
    await waitText('Notion entry actions');
    await waitText('Start with Windows');
    await waitFor('the light theme', () => rootClass('light'));
  });
  await step(flow, 'A switch on the hub', 'The switch "Keep window on top" flips from On to Off and back', async () => {
    const [before, after] = (await toggle('Keep window on top')) || [];
    if (before === undefined || before === after) throw new Error('The switch did not change');
    await waitText(after === 'true' ? 'On' : 'Off');
    const [, back] = (await toggle('Keep window on top')) || [];
    if (back !== before) throw new Error('The switch did not change back');
  });
  await step(flow, 'Notion page', 'The Notion card opens its page: "Settings › Notion" with the sign-in', async () => {
    await openCard('Notion');
    await waitHeading('Notion');
    await waitText('Sign in and choose the Notion pages and databases the app may use.');
    await waitText('Sign in with Notion');
  });
  await step(flow, 'Back to the hub', 'The back arrow returns to the hub', async () => {
    await click('Back');
    await waitHeading('Settings');
    await waitText('Windows');
  });
  await step(flow, 'Workspaces page: adding needs a sign-in', 'A message bar says "Not signed in to Notion." and "Add workspace" is switched off', async () => {
    await openCard('Workspaces');
    await waitHeading('Workspaces');
    await waitText('Not signed in to Notion.');
    const off = await evaluate("[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Add workspace') && b.disabled)");
    if (!off) throw new Error('"Add workspace" is not switched off while signed out');
  });
  await step(flow, 'Escape goes back', 'The Escape key returns from the Workspaces page to the hub', async () => {
    await press('Escape');
    await waitHeading('Settings');
  });
  await step(flow, 'Notion entry actions page', 'The switch "Show Open in Notion link" flips, and the hub shows it in the card\'s summary', async () => {
    await openCard('Notion entry actions');
    await waitHeading('Notion entry actions');
    const [before, after] = (await toggle('Open in Notion', 'contains')) || [];
    if (before === undefined || before === after) throw new Error('The switch did not change');
    await click('Back');
    await waitHeading('Settings');
    await waitText('Archive');
  });
  await step(flow, 'Appearance page', 'Theme (System), Language, Date format and Time format, each a card with a drop-down list', async () => {
    await openCard('Appearance');
    await waitHeading('Appearance');
    await waitText('Theme');
    await waitText('Time format');
    const system = await evaluate("[...document.querySelectorAll('select')].some((s) => s.selectedOptions[0] && s.selectedOptions[0].textContent === 'System')");
    if (!system) throw new Error('The theme list does not say "System"');
  });

  flow = 'English, dark';
  await step(flow, 'Dark theme', 'Choosing Dark turns the whole app dark at once', async () => {
    await choose('Dark');
    await waitFor('the dark theme', () => rootClass('dark'));
  });
  await step(flow, 'Settings hub in dark', 'Back shows the hub in dark; the Appearance card now says Dark', async () => {
    await click('Back');
    await waitHeading('Settings');
    await waitText('Dark, English');
  });
  await step(flow, 'Sync page in dark', 'Sync is switched off while signed out, with a message bar that says why', async () => {
    await openCard('Sync');
    await waitHeading('Sync');
    await waitText('Not signed in to Notion.');
    const off = await evaluate("[...document.querySelectorAll('[role=switch]')].some((b) => b.disabled)");
    if (!off) throw new Error('The sync switch is not switched off while signed out');
    await click('Back');
    await waitHeading('Settings');
  });
  await step(flow, 'Set-up screen in dark', 'Back from the hub shows "Connect to Notion", readable in dark', async () => {
    await click('Back');
    await waitText('Connect to Notion');
    await waitText('Open settings');
  });

  flow = 'Dutch, dark';
  await step(flow, 'Switch the language to Dutch', 'The Appearance page is now "Instellingen › Weergave"', async () => {
    await click('Open settings');
    await openCard('Appearance');
    await choose('Nederlands');
    await waitHeading('Weergave');
    await waitText('Instellingen');
    await waitText('Thema');
  });
  await step(flow, 'Settings hub in Dutch', 'The hub and its summaries are in Dutch', async () => {
    await click('Terug');
    await waitHeading('Instellingen');
    await waitText('Werkruimtes');
    await waitText('Niet aangemeld');
  });
  await step(flow, 'Set-up screen', 'Shows "Verbind met Notion"', async () => {
    await click('Terug');
    await waitText('Verbind met Notion');
    await waitText('Naar instellingen');
  });
  flow = 'Dutch, light';
  await step(flow, 'Light theme', 'Choosing Licht turns the whole app light', async () => {
    await click('Naar instellingen');
    await openCard('Weergave');
    await choose('Licht');
    await waitFor('the light theme', () => rootClass('light'));
  });
  await step(flow, 'Set-up screen', 'Shows "Verbind met Notion" in light', async () => {
    await click('Terug');
    await waitHeading('Instellingen');
    await click('Terug');
    await waitText('Verbind met Notion');
  });
}

// ---- Main ----

rmSync(OUT, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

let crashed = null;
try {
  await startApp();
  await walk();
} catch (error) {
  crashed = error;
  console.error(error);
} finally {
  await stopApp();
}

const steps = parseSteps(existsSteps());
if (crashed) steps.push({ status: 'FAIL', flow: 'Run', step: 'The walk stopped early', detail: String(crashed.message).split('\n')[0], shot: '' });
writeFileSync(join(OUT, 'README.md'), buildReport(steps));
console.log(`\n${steps.filter((s) => s.status === 'OK').length} of ${steps.length} steps passed. Results in ${OUT}`);
process.exit(crashed || failures.length ? 1 : 0);

function existsSteps() {
  try {
    return readFileSync(join(OUT, 'steps.jsonl'), 'utf8');
  } catch {
    return '';
  }
}
