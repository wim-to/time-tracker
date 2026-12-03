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
import { buildReport, findByLabel, findOption, parseSteps, pickPageTarget, settingsFolder, shotName, textShown } from './screenshots-lib.mjs';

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
// A fresh settings folder: signed out, which makes the app open Settings first; Back shows the
// set-up screen. English (the machine's language), light. The window is
// a fixed 340 x 620 widget, so there is no narrow or wide variant. Signing in to Notion (a button
// in Settings opens the browser) is never clicked, so the timer, workspaces and entries are not covered.

/** Scrolls the element whose own text is `text` to the top of the view. */
const scrollToText = (text) =>
  evaluate(`(() => { const want = ${JSON.stringify(text)}.toLowerCase();
    const el = [...document.querySelectorAll('label, h1, h2, p, span, div')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === want);
    if (!el) return false; el.scrollIntoView({ block: 'start' }); return true; })()`);

/** Clicks a check box and returns whether it changed: [before, after]. The app saves the setting first, so the box is read a moment later. */
const toggle = (label, mode) =>
  evaluate(`(async () => { const el = ${inPage(findByLabel, label, mode)}; if (!el) return null; const before = el.checked; el.click();
    await new Promise((done) => setTimeout(done, 500)); return [before, el.checked]; })()`);

const rootClass = (name) => evaluate(`document.documentElement.classList.contains(${JSON.stringify(name)})`);

async function walk() {
  await viewport(340, 620);
  await waitFor('the first screen', async () => (await pageText()).trim() !== '', 30);

  let flow = 'English, light';
  await step(flow, 'First start: Settings', 'Signed out, the app opens Settings: the Notion sign-in, Sync and Workspaces', async () => {
    await waitText('Sign in and choose the Notion pages and databases the app may use.');
    await waitText('No workspaces yet.');
    await waitFor('the light theme', () => rootClass('light'));
  });
  await step(flow, 'Add workspace needs a sign-in', 'The button "+ Add workspace" is there but switched off', async () => {
    const off = await evaluate("[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Add workspace') && b.disabled)");
    if (!off) throw new Error('"+ Add workspace" is not switched off while signed out');
  });
  await step(flow, 'Window options', 'A check box flips: "Keep window on top"', async () => {
    await scrollToText('Keep window on top');
    const [before, after] = (await toggle('Keep window on top', 'contains')) || [];
    if (before === undefined || before === after) throw new Error('The check box did not change');
    await toggle('Keep window on top', 'contains');
  });
  await step(flow, 'Notion entry actions', 'The check box "Show Open in Notion link" flips', async () => {
    await scrollToText('Notion entry actions');
    const [before, after] = (await toggle('Open in Notion', 'contains')) || [];
    if (before === undefined || before === after) throw new Error('The check box did not change');
  });
  await step(flow, 'Appearance and language', 'Appearance, Language, Date format and Time format at the bottom', async () => {
    await scrollToText('Appearance');
    await waitText('Time format');
    await scrollToText('Time format');
  });

  flow = 'English, dark';
  await step(flow, 'Dark appearance', 'The whole app turns dark', async () => {
    await scrollToText('Appearance');
    await click('Dark');
    await waitFor('the dark theme', () => rootClass('dark'));
  });
  await step(flow, 'Set-up screen in dark', 'Back from Settings shows "Connect to Notion", readable in dark', async () => {
    await click('Back');
    await waitText('Connect to Notion');
    await waitText('Open settings');
  });

  flow = 'Dutch, dark';
  await step(flow, 'Switch the language to Dutch', 'The settings are now in Dutch', async () => {
    await click('Open settings');
    await waitText('Workspaces');
    await scrollToText('Language');
    await choose('Nederlands');
    await waitText('Instellingen');
    await waitText('Werkruimtes');
  });
  await step(flow, 'Set-up screen', 'Shows "Verbind met Notion"', async () => {
    await click('Terug');
    await waitText('Verbind met Notion');
    await waitText('Naar instellingen');
  });
  flow = 'Dutch, light';
  await step(flow, 'Light appearance', 'The whole app turns light', async () => {
    await click('Naar instellingen');
    await scrollToText('Weergave');
    await click('Licht');
    await waitFor('the light theme', () => rootClass('light'));
  });
  await step(flow, 'Set-up screen', 'Shows "Verbind met Notion" in light', async () => {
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
