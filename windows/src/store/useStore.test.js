import test from 'node:test';
import assert from 'node:assert/strict';

test('init is idempotent when React StrictMode invokes its effect twice', async () => {
  let settingsReads = 0;
  let intervalCount = 0;

  globalThis.window = {
    notionAPI: {
      getSettings: async () => {
        settingsReads += 1;
        return {};
      },
    },
  };
  globalThis.document = {
    documentElement: {
      classList: { add() {}, remove() {} },
    },
  };

  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = () => {
    intervalCount += 1;
    return intervalCount;
  };

  try {
    const { useStore } = await import('./useStore.js');
    await Promise.all([useStore.getState().init(), useStore.getState().init()]);

    assert.equal(settingsReads, 1);
    assert.equal(intervalCount, 1);
  } finally {
    globalThis.setInterval = originalSetInterval;
  }
});

test('a failed running-timer query keeps the active timer instead of clearing it', async () => {
  const { useStore } = await import('./useStore.js');
  const api = globalThis.window.notionAPI;
  const saved = [];
  api.saveSettings = async (data) => { saved.push(data); };
  api.setTimerRunning = () => {};
  api.getPageProperties = async () => ({});

  const ws = {
    id: 'ws1',
    name: 'Work',
    timeEntriesDbId: 'db1',
    propertyMap: { timeEntryStatusProp: 'Status', timeEntryStatusRunning: 'Running', timeEntryDateProp: 'Date' },
  };
  const runningTimer = () => ({
    running: true,
    notionPageId: 'p1',
    workspaceId: 'ws1',
    rawStart: new Date(),
    tickInterval: null,
    propertyMap: ws.propertyMap,
  });

  api.fetchRunningTimers = async () => { throw new Error('Network error reaching Notion'); };
  useStore.setState({ notionAccount: { workspaceName: 'Team' }, workspaces: [ws], timer: runningTimer(), runningTimers: [], runningTimersLoading: false });
  await useStore.getState().loadRunningTimers();
  assert.equal(useStore.getState().timer.running, true);
  assert.ok(!saved.some((d) => 'activeTimer' in d && d.activeTimer === null));

  // A query that succeeds without the entry still means it was stopped elsewhere.
  api.fetchRunningTimers = async () => [];
  await useStore.getState().loadRunningTimers();
  assert.equal(useStore.getState().timer.running, false);
});

test('startTimer starts at a picked time, yesterday when it is later than now, else now', async () => {
  const { useStore } = await import('./useStore.js');
  const api = globalThis.window.notionAPI;
  const starts = [];
  api.createTimeEntry = async ({ startISO }) => { starts.push(new Date(startISO)); return { pageId: `p${starts.length}` }; };
  api.saveSettings = async () => {};
  api.setTimerRunning = () => {};
  api.fetchRunningTimers = async () => [];
  api.fetchRecentEntries = async () => [];

  const ws = { id: 'ws1', name: 'Work', timeEntriesDbId: 'db1', propertyMap: {} };
  const idle = () => useStore.setState({
    notionAccount: { workspaceName: 'Team' }, workspaces: [ws], selectedWorkspaceId: 'ws1', description: '',
    extraFieldDefs: [], extraValues: {}, extrasLoading: false, isStarting: false,
    timer: { ...useStore.getState().timer, running: false, tickInterval: null },
  });

  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  try {
    const hourAgo = new Date(Date.now() - 3600 * 1000);
    idle();
    await useStore.getState().startTimer(hourAgo);
    assert.equal(starts[0].getTime(), Math.floor(hourAgo.getTime() / 60000) * 60000);

    const inAnHour = new Date(Date.now() + 3600 * 1000);
    idle();
    await useStore.getState().startTimer(inAnHour);
    assert.ok(starts[1].getTime() < Date.now());
    assert.ok(Date.now() - starts[1].getTime() > 22 * 3600 * 1000);

    // A click event (Start bound straight to onClick) is not a start time.
    idle();
    const before = Date.now();
    await useStore.getState().startTimer({ type: 'click' });
    assert.ok(Math.abs(starts[2].getTime() - before) < 120 * 1000);
  } finally {
    globalThis.setInterval = originalSetInterval;
  }
});

test('savePreset adds a new preset at the end and edits one in place', async () => {
  const { useStore } = await import('./useStore.js');
  const api = globalThis.window.notionAPI;
  api.saveSettings = async () => {};
  api.notifySettingsChanged = () => {};
  const ws = { id: 'ws1', name: 'Work', presets: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
  useStore.setState({ workspaces: [ws, { id: 'ws2', name: 'Other', presets: [] }] });

  await useStore.getState().savePreset({ workspaceId: 'ws1', name: ' C ', pageTitle: 'Standup', extraValues: { Billable: true } });
  let presets = useStore.getState().workspaces[0].presets;
  assert.deepEqual(presets.map((p) => p.name), ['A', 'B', 'C']);
  assert.equal(presets[2].pageTitle, 'Standup');
  assert.deepEqual(presets[2].extraValues, { Billable: true });

  await useStore.getState().savePreset({ workspaceId: 'ws1', presetId: 'a', name: 'A2', pageTitle: '', extraValues: {} });
  presets = useStore.getState().workspaces[0].presets;
  assert.deepEqual(presets.map((p) => [p.id, p.name]), [['a', 'A2'], ['b', 'B'], [presets[2].id, 'C']]);
  assert.equal(useStore.getState().workspaces[1].presets.length, 0);

  // A preset needs a name.
  await useStore.getState().savePreset({ workspaceId: 'ws1', name: '  ' });
  assert.equal(useStore.getState().workspaces[0].presets.length, 3);
});

test('recent entries say they could not load only when a query failed and nothing is left', async () => {
  const { useStore } = await import('./useStore.js');
  const api = globalThis.window.notionAPI;
  const ws = (id) => ({
    id,
    name: id,
    timeEntriesDbId: 'db-' + id,
    propertyMap: { timeEntryStatusProp: 'Status', timeEntryStatusDone: 'Done', timeEntryDateProp: 'Date' },
  });
  const entry = { pageId: 'e1', title: 'Entry', startISO: '2026-11-13T09:00:00Z', endISO: '2026-11-13T10:00:00Z' };

  api.fetchRecentEntries = async () => { throw new Error('Network error reaching Notion'); };
  useStore.setState({ notionAccount: { workspaceName: 'Team' }, workspaces: [ws('a')], recentEntries: [], recentEntriesLoading: false });
  await useStore.getState().loadRecentEntries();
  assert.equal(useStore.getState().recentEntriesFailed, true);

  // One workspace failing while another loads shows the entries, not the error.
  api.fetchRecentEntries = async (dbId) => { if (dbId === 'db-a') throw new Error('down'); return [entry]; };
  useStore.setState({ workspaces: [ws('a'), ws('b')], recentEntries: [] });
  await useStore.getState().loadRecentEntries();
  assert.equal(useStore.getState().recentEntriesFailed, false);
  assert.equal(useStore.getState().recentEntries.length, 1);

  // An empty list that loaded fine is not an error.
  api.fetchRecentEntries = async () => [];
  useStore.setState({ workspaces: [ws('a')], recentEntries: [] });
  await useStore.getState().loadRecentEntries();
  assert.equal(useStore.getState().recentEntriesFailed, false);
});

test('a downloaded update shows one lasting message with a restart button', async () => {
  const { useStore } = await import('./useStore.js');
  const api = globalThis.window.notionAPI;
  let installs = 0;
  api.installUpdate = async () => { installs += 1; return true; };
  useStore.setState({ toasts: [] });

  useStore.getState().showUpdateReady('1.11.0');
  useStore.getState().showUpdateReady('1.11.0');
  useStore.getState().showUpdateReady(null);
  const toasts = useStore.getState().toasts;
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].sticky, true);
  assert.match(toasts[0].message, /1\.11\.0/);

  toasts[0].action.run();
  assert.equal(installs, 1);
});

// A running timer in workspace ws1, for the tests below.
const runningState = (overrides = {}) => ({
  notionAccount: { workspaceName: 'Team' },
  workspaces: [{
    id: 'ws1',
    name: 'Work',
    timeEntriesDbId: 'db1',
    extraProps: [{ propName: 'Client' }],
    roundingMinutes: 0,
    propertyMap: { timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusDone: 'Done' },
  }],
  selectedWorkspaceId: 'ws1',
  description: 'Saved',
  extraFieldDefs: [{ name: 'Client', type: 'rich_text', options: [] }],
  extraValues: { Client: 'Acme' },
  extrasLoading: false,
  isStarting: false,
  isStopping: false,
  view: 'timer',
  showAlreadyRunningWarning: false,
  pendingStartAction: null,
  toasts: [],
  runningTimers: [],
  timer: {
    running: true,
    notionPageId: 'p1',
    workspaceId: 'ws1',
    rawStart: new Date(Date.now() - 2 * 3600 * 1000),
    roundedStart: new Date(Date.now() - 2 * 3600 * 1000),
    startISO: 'earlier',
    tickInterval: null,
    propertyMap: { timeEntryTitleProp: 'Name', timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusDone: 'Done' },
  },
  ...overrides,
});

/** Replaces the Notion calls the stop/refresh paths make with quiet fakes; returns what was recorded. */
function quietApi() {
  const api = globalThis.window.notionAPI;
  const log = { saved: [], stopped: [], updated: [] };
  api.saveSettings = async (data) => { log.saved.push(data); };
  api.setTimerRunning = () => {};
  api.fetchRunningTimers = async () => [];
  api.fetchRecentEntries = async () => [];
  api.fetchDatabasePages = async () => [];
  api.getPageProperties = async () => ({ Client: { rich_text: [{ plain_text: 'From Notion' }] } });
  api.getDatabaseSchema = async () => ({ Client: { type: 'rich_text' } });
  api.stopTimeEntry = async (params) => { log.stopped.push(params); return { ok: true }; };
  api.updatePage = async (pageId, properties) => { log.updated.push({ pageId, properties }); return { ok: true }; };
  return { api, log };
}

test('a failed schema fetch keeps the extra field values instead of emptying them', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  useStore.setState(runningState());
  const ws = useStore.getState().workspaces[0];

  api.getDatabaseSchema = async () => { throw new Error('Network error reaching Notion'); };
  await useStore.getState().refreshActiveTimerFieldsFromNotion('p1', 'ws1', ws.propertyMap);
  assert.deepEqual(useStore.getState().extraValues, { Client: 'Acme' });
  assert.deepEqual(log.saved.at(-1).activeTimer.extraValues, { Client: 'Acme' });

  // With the schema, Notion's values are taken as before.
  api.getDatabaseSchema = async () => ({ Client: { type: 'rich_text' } });
  await useStore.getState().refreshActiveTimerFieldsFromNotion('p1', 'ws1', ws.propertyMap);
  assert.deepEqual(useStore.getState().extraValues, { Client: 'From Notion' });
});

test('startTimer says whether a timer was started', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  try {
    const idle = () => useStore.setState(runningState({ timer: { ...useStore.getState().timer, running: false, notionPageId: null }, extraFieldDefs: [], extraValues: {} }));

    idle();
    api.createTimeEntry = async () => { throw new Error('down'); };
    assert.equal(await useStore.getState().startTimer(), false);

    idle();
    api.createTimeEntry = async () => ({ pageId: 'new1' });
    assert.equal(await useStore.getState().startTimer(), true);

    // Already running: nothing new is started.
    assert.equal(await useStore.getState().startTimer(), false);
  } finally {
    globalThis.setInterval = originalSetInterval;
  }
});

test('the tray\'s "Stop timer" saves unsaved edits first, and leaves the timer running when that fails', async () => {
  const { useStore, setPendingEditsFlusher } = await import('./useStore.js');
  const { api } = quietApi();
  const order = [];
  api.stopTimeEntry = async () => { order.push('stop'); return { ok: true }; };
  try {
    useStore.setState(runningState());
    setPendingEditsFlusher(async () => { order.push('flush'); return false; });
    await useStore.getState().stopTimerFromTray();
    assert.deepEqual(order, ['flush']);
    assert.equal(useStore.getState().timer.running, true);

    setPendingEditsFlusher(async () => { order.push('flush'); return true; });
    await useStore.getState().stopTimerFromTray();
    assert.deepEqual(order, ['flush', 'flush', 'stop']);
    assert.equal(useStore.getState().timer.running, false);

    // Without a timer view on screen there is nothing to save; stopping still works.
    setPendingEditsFlusher(null);
    useStore.setState(runningState());
    await useStore.getState().stopTimerFromTray();
    assert.equal(useStore.getState().timer.running, false);
  } finally {
    setPendingEditsFlusher(null);
  }
});

test('"Stop and start new" saves unsaved edits before it stops the running timer', async () => {
  const { useStore, setPendingEditsFlusher } = await import('./useStore.js');
  const { api } = quietApi();
  const order = [];
  api.stopTimeEntry = async () => { order.push('stop'); return { ok: true }; };
  try {
    // Edits that can't be saved: the running timer is kept.
    useStore.setState(runningState());
    setPendingEditsFlusher(async () => { order.push('flush'); return false; });
    useStore.getState().onPlusButtonClicked();
    await useStore.getState().pendingStartAction();
    assert.deepEqual(order, ['flush']);
    assert.equal(useStore.getState().timer.running, true);

    setPendingEditsFlusher(async () => { order.push('flush'); return true; });
    useStore.getState().onPlusButtonClicked();
    await useStore.getState().pendingStartAction();
    assert.deepEqual(order, ['flush', 'flush', 'stop']);
    assert.equal(useStore.getState().timer.running, false);
  } finally {
    setPendingEditsFlusher(null);
  }
});

test('stopBlockedReason names what still has to be filled in before stopping', async () => {
  const { stopBlockedReason } = await import('./useStore.js');
  const defs = [
    { name: 'Client', type: 'rich_text', required: true },
    { name: 'Note', type: 'rich_text' },
  ];
  const filled = { Client: 'Acme', Note: '' };
  assert.equal(
    stopBlockedReason({ descriptionRequired: true, description: '  ', extraFieldDefs: defs, extraValues: filled }),
    'toastDescriptionBeforeStopping'
  );
  assert.equal(
    stopBlockedReason({ descriptionRequired: false, description: '', extraFieldDefs: defs, extraValues: filled }),
    null
  );
  assert.equal(
    stopBlockedReason({ descriptionRequired: true, description: 'Call', extraFieldDefs: defs, extraValues: { Client: '' } }),
    'toastRequiredBeforeStopping'
  );
  assert.equal(
    stopBlockedReason({ descriptionRequired: true, description: 'Call', extraFieldDefs: defs, extraValues: filled }),
    null
  );
  // An optional field may stay empty.
  assert.equal(stopBlockedReason({ extraFieldDefs: [{ name: 'Note', type: 'rich_text' }], extraValues: {} }), null);
});

const requiredState = (overrides = {}) => {
  const base = runningState();
  return {
    ...base,
    workspaces: [{ ...base.workspaces[0], descriptionRequired: true }],
    extraFieldDefs: [{ name: 'Client', type: 'rich_text', options: [], required: true }],
    ...overrides,
  };
};

test('every way of stopping refuses while a required field is empty, and says so on the timer screen', async () => {
  const { useStore, setPendingEditsFlusher } = await import('./useStore.js');
  const { api } = quietApi();
  const order = [];
  api.stopTimeEntry = async () => { order.push('stop'); return { ok: true }; };
  setPendingEditsFlusher(async () => { order.push('flush'); return true; });
  const lastToast = () => useStore.getState().toasts.at(-1);
  try {
    // The tray's "Stop timer", picked while Settings is open, without a description.
    useStore.setState(requiredState({ description: '', view: 'settings' }));
    await useStore.getState().stopTimerFromTray();
    assert.deepEqual(order, []);
    assert.equal(useStore.getState().timer.running, true);
    assert.equal(useStore.getState().view, 'timer');
    assert.equal(lastToast().type, 'error');
    assert.match(lastToast().message, /description/i);

    // "Stop and start new" with a required extra field left empty.
    useStore.setState(requiredState({ extraValues: { Client: '' }, view: 'settings' }));
    useStore.getState().onPlusButtonClicked();
    await useStore.getState().pendingStartAction();
    assert.deepEqual(order, []);
    assert.equal(useStore.getState().timer.running, true);
    assert.equal(useStore.getState().view, 'timer');
    assert.match(lastToast().message, /required/i);

    // The Stop button's own path (stopTimer) is held to the same check.
    useStore.setState(requiredState({ description: '' }));
    await useStore.getState().stopTimer();
    assert.deepEqual(order, []);
    assert.equal(useStore.getState().timer.running, true);
    assert.equal(useStore.getState().isStopping, false);

    // Everything filled in: the tray stops the timer as before.
    useStore.setState(requiredState());
    await useStore.getState().stopTimerFromTray();
    assert.deepEqual(order, ['flush', 'stop']);
    assert.equal(useStore.getState().timer.running, false);
  } finally {
    setPendingEditsFlusher(null);
  }
});

test('the required-field check looks at what is typed on the timer screen, not at what was last saved', async () => {
  const { useStore, setPendingEditsReader } = await import('./useStore.js');
  const { api } = quietApi();
  let stops = 0;
  api.stopTimeEntry = async () => { stops += 1; return { ok: true }; };
  try {
    // Saved description present, but emptied on screen: refused.
    useStore.setState(requiredState());
    setPendingEditsReader(() => ({ description: '', extraValues: { Client: 'Acme' } }));
    await useStore.getState().stopTimerFromTray();
    assert.equal(stops, 0);
    assert.equal(useStore.getState().timer.running, true);

    // Nothing saved yet, but typed on screen: allowed.
    useStore.setState(requiredState({ description: '', extraValues: { Client: '' } }));
    setPendingEditsReader(() => ({ description: 'Call', extraValues: { Client: 'Acme' } }));
    await useStore.getState().stopTimerFromTray();
    assert.equal(stops, 1);
    assert.equal(useStore.getState().timer.running, false);
  } finally {
    setPendingEditsReader(null);
  }
});

test('a stop writes the start Notion has now, not an older one held here', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  const { toNotionDateTime } = await import('../lib/format.js');
  const ws = { id: 'ws1', name: 'Work', roundingMinutes: 0, propertyMap: {} };
  const hoursAgo = (h) => new Date(Math.floor(Date.now() / 60000) * 60000 - h * 3600 * 1000);

  // Changed on the phone or in Notion: three hours ago there, two hours ago here.
  api.getPageProperties = async () => ({ Date: { date: { start: toNotionDateTime(hoursAgo(3)), end: null } } });
  useStore.setState(runningState({ workspaces: [ws], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().stopTimer();
  assert.equal(log.stopped.length, 1);
  assert.equal(log.stopped[0].startISO, toNotionDateTime(hoursAgo(3)));
  assert.equal(useStore.getState().timer.running, false);

  // Notion can't be read: whether the entry was already stopped elsewhere is unknown, so nothing
  // is written, the timer keeps running and the message offers to try again.
  api.getPageProperties = async () => { throw new Error('Network error reaching Notion'); };
  useStore.setState(runningState({ workspaces: [ws], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().stopTimer();
  assert.equal(log.stopped.length, 1);
  assert.equal(useStore.getState().timer.running, true);
  const failed = useStore.getState().toasts.find((toast) => toast.stopOf);
  // Try again, now that Notion answers: the start held here, as Notion has it.
  const held = useStore.getState().timer.rawStart;
  api.getPageProperties = async () => ({ Date: { date: { start: toNotionDateTime(held), end: null } } });
  await failed.action.run();
  assert.equal(log.stopped.length, 2);
  assert.equal(log.stopped[1].startISO, toNotionDateTime(held));
  assert.equal(useStore.getState().timer.running, false);

  // A manual end before the start Notion has now is refused, as before the start held here.
  api.getPageProperties = async () => ({ Date: { date: { start: toNotionDateTime(hoursAgo(1)), end: null } } });
  useStore.setState(runningState({ workspaces: [ws], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().stopTimer(hoursAgo(1.5));
  assert.equal(log.stopped.length, 2);
  assert.equal(useStore.getState().timer.running, true);
  useStore.setState({ timer: { ...useStore.getState().timer, running: false }, toasts: [] });
});

test('a preset picked while a timer runs shows its question on the timer screen', async () => {
  const { useStore } = await import('./useStore.js');
  quietApi();
  useStore.setState(runningState({ view: 'settings' }));
  await useStore.getState().applyPreset('ws1', { id: 'a', name: 'A', pageTitle: 'Standup' });
  assert.equal(useStore.getState().showAlreadyRunningWarning, true);
  assert.equal(useStore.getState().view, 'timer');
  useStore.getState().onCancelAlreadyRunning();
});

test('the start time is only written when it changed, never in the future, and keeps the extra fields', async () => {
  const { useStore } = await import('./useStore.js');
  const { toNotionDateTime } = await import('../lib/format.js');
  const { log } = quietApi();
  const start = new Date(Date.now() - 2 * 3600 * 1000);
  start.setSeconds(0, 0);
  useStore.setState(runningState());
  useStore.setState({ timer: { ...useStore.getState().timer, rawStart: start, roundedStart: start, startISO: toNotionDateTime(start) } });

  // Unchanged: nothing is written.
  assert.equal(await useStore.getState().updateStartTime(new Date(start)), false);
  assert.equal(log.updated.length, 0);
  assert.equal(log.saved.length, 0);

  // In the future: refused, with a message.
  assert.equal(await useStore.getState().updateStartTime(new Date(Date.now() + 3600 * 1000)), false);
  assert.equal(log.updated.length, 0);
  assert.equal(useStore.getState().timer.rawStart.getTime(), start.getTime());
  assert.equal(useStore.getState().toasts.length, 1);

  // Earlier: written to Notion, and the saved timer keeps its extra field values.
  const earlier = new Date(start.getTime() - 3600 * 1000);
  assert.equal(await useStore.getState().updateStartTime(earlier), true);
  assert.equal(log.updated.length, 1);
  assert.deepEqual(log.updated[0].properties, { Date: { date: { start: toNotionDateTime(earlier), end: null } } });
  assert.deepEqual(log.saved.at(-1).activeTimer.extraValues, { Client: 'Acme' });
  assert.equal(useStore.getState().timer.rawStart.getTime(), earlier.getTime());
});

test('a setting changed while settings are being pushed is still pushed afterwards', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  api.getSyncedSettings = async () => ({ updatedAt: '2026-01-01T00:00:00.000Z', workspaces: [] });
  const during = '2026-03-03T00:00:00.000Z';
  api.putSyncedSettings = async () => {
    // The user changes a setting while the push is on its way.
    useStore.setState({ settingsUpdatedAt: during });
    return { accepted: true };
  };
  const pushed = '2026-02-02T00:00:00.000Z';
  useStore.setState({ ...runningState(), syncEnabled: true, syncing: false, settingsUpdatedAt: pushed, lastSyncedUpdatedAt: '2026-01-01T00:00:00.000Z' });

  await useStore.getState().syncNow();
  assert.equal(useStore.getState().lastSyncedUpdatedAt, pushed);
  assert.equal(useStore.getState().settingsUpdatedAt, during);
  assert.equal(log.saved.at(-1).lastSyncedUpdatedAt, pushed);
  assert.equal(log.saved.at(-1).syncedSettings.updatedAt, pushed);
  assert.ok(!('settingsUpdatedAt' in log.saved.at(-1)));

  // Settings from before sync existed get their first timestamp from the push.
  api.putSyncedSettings = async () => ({ accepted: true });
  api.getSyncedSettings = async () => null;
  useStore.setState({ settingsUpdatedAt: null, lastSyncedUpdatedAt: null });
  await useStore.getState().syncNow();
  const { settingsUpdatedAt, lastSyncedUpdatedAt } = useStore.getState();
  assert.ok(settingsUpdatedAt);
  assert.equal(settingsUpdatedAt, lastSyncedUpdatedAt);
});

// ---- Another Notion account signs in ----

test('another Notion account starts with its own settings: nothing of the previous account stays', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  const trayStates = [];
  api.setTimerRunning = (running) => trayStates.push(running);
  let settingsChanged = 0;
  api.notifySettingsChanged = () => { settingsChanged += 1; };
  // What the main process left in the settings file for the new account.
  const home = { id: 'home', name: 'Home', timeEntriesDbId: 'db-home', extraProps: [], roundingMinutes: 0, propertyMap: {} };
  api.getSettings = async () => ({ workspaces: [home], lastUsedWorkspaceId: 'home', settingsUpdatedAt: '2026-05-05T00:00:00.000Z', lastSyncedUpdatedAt: '2026-05-05T00:00:00.000Z', theme: 'light' });

  useStore.setState({
    ...runningState(),
    theme: 'dark',
    settingsUpdatedAt: '2026-12-01T00:00:00.000Z',
    lastSyncedUpdatedAt: '2026-11-01T00:00:00.000Z',
    runningTimers: [{ pageId: 'p1', workspaceId: 'ws1', title: 'Saved' }],
    recentEntries: [{ pageId: 'p0', workspaceId: 'ws1', title: 'Yesterday' }],
    recentlyStopped: { p9: Date.now() },
    deleteConfirm: { pageId: 'p0', title: 'Yesterday' },
    pendingStartAction: async () => {},
  });

  const reload = useStore.getState().switchedAccount();
  // Straight away, before the new settings are read.
  let s = useStore.getState();
  assert.deepEqual(s.workspaces, []);
  assert.equal(s.timer.running, false);
  assert.equal(s.timer.notionPageId, null);
  assert.equal(s.description, '');
  assert.deepEqual(s.extraValues, {});
  assert.deepEqual(s.extraFieldDefs, []);
  assert.deepEqual(s.runningTimers, []);
  assert.deepEqual(s.recentEntries, []);
  assert.deepEqual(s.recentlyStopped, {});
  assert.equal(s.deleteConfirm, null);
  assert.equal(s.pendingStartAction, null);
  assert.equal(s.selectedWorkspaceId, null);
  assert.equal(s.settingsUpdatedAt, null);
  assert.equal(s.lastSyncedUpdatedAt, null);
  assert.deepEqual(trayStates, [false]);

  await reload;
  s = useStore.getState();
  assert.deepEqual(s.workspaces.map((w) => w.id), ['home']);
  assert.equal(s.selectedWorkspaceId, 'home');
  assert.equal(s.settingsUpdatedAt, '2026-05-05T00:00:00.000Z');
  assert.equal(s.lastSyncedUpdatedAt, '2026-05-05T00:00:00.000Z');
  // The theme it was last used with, not the one of the previous account.
  assert.equal(s.theme, 'light');
  assert.equal(settingsChanged, 1);
  // Nothing of the previous account was written back.
  assert.ok(!log.saved.some((d) => 'workspaces' in d || 'activeTimer' in d));
});

test('a new account without settings here shows Settings and uploads nothing', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  api.getSettings = async () => ({ workspaces: [], lastUsedWorkspaceId: null, settingsUpdatedAt: null, lastSyncedUpdatedAt: null });
  api.notifySettingsChanged = () => {};
  const puts = [];
  api.putSyncedSettings = async (payload) => { puts.push(payload); return { accepted: true }; };
  api.getSyncedSettings = async () => null;
  useStore.setState({ ...runningState(), syncEnabled: true, syncing: false, settingsUpdatedAt: '2026-12-01T00:00:00.000Z', lastSyncedUpdatedAt: null });

  await useStore.getState().switchedAccount();
  assert.equal(useStore.getState().view, 'settings');
  await useStore.getState().syncNow();
  // The previous account's workspaces would have been pushed here before.
  assert.deepEqual(puts, []);

  // And when the new account has settings on the server, those are taken.
  api.getSyncedSettings = async () => ({ updatedAt: '2026-06-06T00:00:00.000Z', workspaces: [{ id: 'srv', name: 'From server', presets: [] }] });
  await useStore.getState().syncNow();
  assert.deepEqual(useStore.getState().workspaces.map((w) => w.id), ['srv']);
  assert.deepEqual(puts, []);
});

test('a sync under way for the previous account is dropped when another account signs in', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  api.getSettings = async () => ({ workspaces: [] });
  api.notifySettingsChanged = () => {};
  const puts = [];
  api.putSyncedSettings = async (payload) => { puts.push(payload); return { accepted: true }; };
  let answer;
  api.getSyncedSettings = () => new Promise((resolve) => { answer = resolve; });
  useStore.setState({ ...runningState(), syncEnabled: true, syncing: false, settingsUpdatedAt: null, lastSyncedUpdatedAt: null });

  const syncing = useStore.getState().syncNow();
  await useStore.getState().switchedAccount();
  // The previous account's settings arrive late.
  answer({ updatedAt: '2026-07-07T00:00:00.000Z', workspaces: [{ id: 'old', name: 'Previous account', presets: [] }] });
  await syncing;

  const s = useStore.getState();
  assert.deepEqual(s.workspaces, []);
  assert.equal(s.settingsUpdatedAt, null);
  assert.equal(s.syncing, false);
  assert.deepEqual(puts, []);
});

test('lists and a timer start under way for the previous account do not land in the new one', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  api.getSettings = async () => ({ workspaces: [] });
  api.notifySettingsChanged = () => {};
  const waiting = [];
  const later = () => new Promise((resolve) => { waiting.push(resolve); });
  api.fetchRunningTimers = later;
  api.fetchRecentEntries = later;
  api.createTimeEntry = later;
  const state = runningState();
  state.workspaces[0].propertyMap.timeEntryStatusRunning = 'Running';
  useStore.setState({ ...state, timer: { ...state.timer, running: false, notionPageId: null }, runningTimersLoading: false, recentEntriesLoading: false });

  const running = useStore.getState().loadRunningTimers();
  const recent = useStore.getState().loadRecentEntries();
  const start = useStore.getState().startTimer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(waiting.length, 3);

  await useStore.getState().switchedAccount();
  waiting[0]([{ pageId: 'old-running', title: 'Previous', startISO: '2026-12-04T08:00:00.000Z' }]);
  waiting[1]([{ pageId: 'old-recent', title: 'Previous', startISO: '2026-12-03T08:00:00.000Z', endISO: '2026-12-03T09:00:00.000Z' }]);
  waiting[2]({ pageId: 'old-new' });
  await Promise.all([running, recent]);
  assert.equal(await start, false);

  const s = useStore.getState();
  assert.deepEqual(s.runningTimers, []);
  assert.deepEqual(s.recentEntries, []);
  assert.equal(s.timer.running, false);
  assert.equal(s.runningTimersLoading, false);
  assert.equal(s.recentEntriesLoading, false);
  assert.equal(s.isStarting, false);
  assert.ok(!log.saved.some((d) => d.activeTimer));
});

test('signing in to another account reloads its settings before anything is loaded or synced', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const order = [];
  // init() ran in the first test with an API that had no onAuthChanged; play the main process here.
  const authChanged = ({ account, accountChanged }) => {
    if (accountChanged) useStore.getState().switchedAccount().catch(() => {});
    useStore.setState({ notionAccount: account });
  };
  api.getSettings = async () => { order.push('settings'); return { workspaces: [{ id: 'home', name: 'Home', timeEntriesDbId: 'db-home', propertyMap: {} }] }; };
  api.notifySettingsChanged = () => {};
  api.getSyncedSettings = async () => { order.push(`sync:${useStore.getState().workspaces.map((w) => w.id)}`); return null; };
  api.putSyncedSettings = async (payload) => { order.push(`put:${payload.workspaces.map((w) => w.id)}`); return { accepted: true }; };
  api.signIn = async () => {
    authChanged({ account: { workspaceName: 'Home' }, reason: 'signedIn', accountChanged: true });
    return { workspaceName: 'Home' };
  };
  useStore.setState({ ...runningState(), notionAccount: null, signingIn: false, syncEnabled: true, syncing: false, settingsUpdatedAt: '2026-12-01T00:00:00.000Z', lastSyncedUpdatedAt: null });

  await useStore.getState().signIn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The sync ran with the new account's workspace, never with the previous account's 'ws1'.
  assert.deepEqual(order, ['settings', 'sync:home', 'put:home']);
});

// ---- Settings sync ----

/** A sync server holding one copy, with the rules of worker/src/sync.js. */
function fakeServer(api, stored = null) {
  const server = { stored, puts: [] };
  api.getSyncedSettings = async () => server.stored && structuredClone(server.stored);
  api.putSyncedSettings = async (payload, base) => {
    server.puts.push({ payload: structuredClone(payload), base });
    if (server.stored && (server.stored.updatedAt !== base || server.stored.updatedAt >= payload.updatedAt)) {
      return { accepted: false, payload: structuredClone(server.stored) };
    }
    server.stored = structuredClone(payload);
    return { accepted: true, payload };
  };
  return server;
}
const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-02-02T00:00:00.000Z';
const T3 = '2026-03-03T00:00:00.000Z';
const wsOf = (id, extra = {}) => ({ id, name: id, timeEntriesDbId: '', extraProps: [], roundingMinutes: 15, presets: [], propertyMap: {}, ...extra });
const idleState = (overrides = {}) => runningState({
  timer: { running: false, notionPageId: null, tickInterval: null },
  extraFieldDefs: [], extraValues: {}, description: '', syncEnabled: true, syncing: false, syncError: null, syncedSettings: null,
  ...overrides,
});

test('a new PC where the language was changed first takes the synced workspaces instead of wiping them', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const server = fakeServer(api, { updatedAt: T1, workspaces: [wsOf('a')], theme: 'dark' });
  useStore.setState(idleState({ workspaces: [], settingsUpdatedAt: T2, lastSyncedUpdatedAt: null }));
  await useStore.getState().syncNow();
  assert.deepEqual(server.puts, []);
  assert.deepEqual(useStore.getState().workspaces.map((w) => w.id), ['a']);
  assert.equal(useStore.getState().settingsUpdatedAt, T1);
});

test('edits made here and on the phone at the same time are both kept', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  const base = { updatedAt: T1, workspaces: [wsOf('a')], theme: 'auto' };
  const server = fakeServer(api, { updatedAt: T2, workspaces: [wsOf('a'), wsOf('phone')], theme: 'auto' });
  useStore.setState(idleState({ workspaces: [wsOf('a', { name: 'Renamed' }), wsOf('pc')], theme: 'dark', settingsUpdatedAt: T3, lastSyncedUpdatedAt: T1, syncedSettings: base }));
  await useStore.getState().syncNow();
  const s = useStore.getState();
  assert.equal(s.syncError, null);
  assert.deepEqual(s.workspaces.map((w) => w.name), ['Renamed', 'pc', 'phone']);
  assert.deepEqual(server.stored.workspaces.map((w) => w.name), ['Renamed', 'pc', 'phone']);
  assert.equal(server.stored.theme, 'dark');
  // In step, and it remembers what it is in step with.
  assert.equal(s.settingsUpdatedAt, server.stored.updatedAt);
  assert.equal(s.lastSyncedUpdatedAt, server.stored.updatedAt);
  assert.equal(log.saved.at(-1).syncedSettings.updatedAt, server.stored.updatedAt);
  await useStore.getState().syncNow();
  assert.equal(server.puts.length, 1);
});

test('another device that was faster with a push is merged with, not overwritten', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const server = fakeServer(api, { updatedAt: T1, workspaces: [wsOf('a')] });
  const get = api.getSyncedSettings;
  api.getSyncedSettings = async () => {
    const answer = await get();
    server.stored = { updatedAt: T2, workspaces: [wsOf('a'), wsOf('phone')] };
    return answer;
  };
  useStore.setState(idleState({ workspaces: [wsOf('a'), wsOf('pc')], settingsUpdatedAt: T3, lastSyncedUpdatedAt: T1, syncedSettings: { updatedAt: T1, workspaces: [wsOf('a')] } }));
  await useStore.getState().syncNow();
  assert.deepEqual(server.stored.workspaces.map((w) => w.id), ['a', 'pc', 'phone']);
  assert.deepEqual(useStore.getState().workspaces.map((w) => w.id), ['a', 'pc', 'phone']);
});

test('a date made while the clock was wrong is replaced instead of refused forever', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const server = fakeServer(api, null);
  useStore.setState(idleState({ workspaces: [wsOf('a')], settingsUpdatedAt: '2031-01-01T00:00:00.000Z', lastSyncedUpdatedAt: null }));
  await useStore.getState().syncNow();
  assert.ok(Date.parse(server.stored.updatedAt) <= Date.now());
  assert.equal(useStore.getState().settingsUpdatedAt, server.stored.updatedAt);
});

test('a workspace deleted on the phone is no longer selected here', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  fakeServer(api, { updatedAt: T2, workspaces: [wsOf('b')] });
  useStore.setState(idleState({ workspaces: [wsOf('a'), wsOf('b')], selectedWorkspaceId: 'a', settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1 }));
  await useStore.getState().syncNow();
  assert.equal(useStore.getState().selectedWorkspaceId, null);
});

// ---- Saving the running entry ----

const stillRunningInNotion = (api) => {
  api.fetchRunningTimers = async () => [{ pageId: 'p1', title: 'Saved', startISO: '2026-12-04T08:00:00.000Z' }];
  api.getPageProperties = async () => { throw new Error('not asked here'); };
};
/** Lets lists that an earlier test left loading finish. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

const twoFields = [{ name: 'Client', type: 'rich_text', options: [] }, { name: 'People', type: 'people', options: [] }];

test('saving a running entry sends only what the user changed', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  stillRunningInNotion(api);
  await settled();
  useStore.setState(runningState({ extraFieldDefs: twoFields, extraValues: { Client: 'Acme', People: 'u1' }, selectedProjectId: 'proj' }));
  assert.equal(await useStore.getState().updateTimerDetails('New text', {}), true);

  assert.deepEqual(Object.keys(log.updated[0].properties), ['Name']);
  assert.equal(await useStore.getState().updateTimerDetails('New text', { Client: 'Other' }), true);
  assert.deepEqual(log.updated[1].properties, { Client: { rich_text: [{ text: { content: 'Other' } }] } });
  // Nothing changed: nothing is sent. An emptied field is cleared in Notion.
  await useStore.getState().updateTimerDetails('New text', { Client: 'Other' });
  assert.equal(log.updated.length, 2);
  await useStore.getState().updateTimerDetails('New text', { People: '' });
  assert.deepEqual(log.updated[2].properties, { People: { people: [] } });
});

test('two quick saves of a field reach Notion in order', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  stillRunningInNotion(api);
  await settled();
  const update = api.updatePage;
  let slow = 20;
  api.updatePage = async (...args) => { await new Promise((r) => setTimeout(r, slow)); slow = 0; return update(...args); };
  useStore.setState(runningState());
  await Promise.all([
    useStore.getState().updateTimerDetails('Saved', { Client: 'First' }),
    useStore.getState().updateTimerDetails('Saved', { Client: 'Acme' }),
  ]);
  assert.deepEqual(log.updated.map((u) => u.properties.Client.rich_text[0].text.content), ['First', 'Acme']);
  assert.equal(useStore.getState().extraValues.Client, 'Acme');
});

test('the project of the last entry is not linked to the next one', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const created = [];
  api.createTimeEntry = async (params) => { created.push(params); return { pageId: `new${created.length}` }; };
  useStore.setState(runningState({ selectedProjectId: 'proj', extraFieldDefs: [], extraValues: {}, recentlyStopped: {} }));
  await useStore.getState().stopTimer();
  await useStore.getState().startTimer();
  assert.equal(created[0].projectId, null);

  // A relation that is also an extra field: the value picked there is the one that counts.
  const state = runningState({ selectedProjectId: 'proj', extraFieldDefs: [{ name: 'Project', type: 'relation', options: [] }], extraValues: { Project: 'picked' } });
  state.workspaces[0].propertyMap.timeEntryRelationProp = 'Project';
  clearInterval(useStore.getState().timer.tickInterval);
  useStore.setState({ ...state, timer: { running: false, notionPageId: null } });
  await useStore.getState().startTimer();
  assert.equal(created[1].projectId, null);
  assert.deepEqual(created[1].extra.Project, { relation: [{ id: 'picked' }] });
  clearInterval(useStore.getState().timer.tickInterval);
});

test('a file kept in Notion is not copied into a new entry or a preset', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const signed = 'https://prod-files-secure.s3.us-west-2.amazonaws.com/x/a.pdf?X-Amz-Algorithm=A&X-Amz-Signature=abc';
  const created = [];
  api.createTimeEntry = async (params) => { created.push(params); return { pageId: 'n' }; };
  useStore.setState(runningState({ timer: { running: false, notionPageId: null }, extraFieldDefs: [{ name: 'File', type: 'files', options: [] }], extraValues: { File: signed } }));
  await useStore.getState().startTimer();
  assert.deepEqual(created[0].extra, {});
  clearInterval(useStore.getState().timer.tickInterval);
  await useStore.getState().savePreset({ workspaceId: 'ws1', name: 'P', pageTitle: '', extraValues: { File: signed, Link: 'https://example.com' } });
  assert.deepEqual(useStore.getState().workspaces[0].presets.at(-1).extraValues, { Link: 'https://example.com' });
});

test('a timer started while the stop of another one was being written stays running', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  useStore.setState(runningState());
  api.stopTimeEntry = async () => {
    useStore.setState((s) => ({ timer: { ...s.timer, notionPageId: 'p2' } }));
    return { ok: true };
  };
  await useStore.getState()._stopActivePage();
  assert.equal(useStore.getState().timer.notionPageId, 'p2');
  assert.equal(useStore.getState().timer.running, true);
  assert.ok(!log.saved.some((d) => d.activeTimer === null));
});

test('a timer found in Notion does not replace the one being started', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const state = runningState();
  state.workspaces[0].propertyMap.timeEntryStatusRunning = 'Running';
  api.fetchRunningTimers = async () => [{ pageId: 'other', title: 'Other', startISO: '2026-12-04T08:00:00.000Z' }];
  useStore.setState({ ...state, isStarting: true, runningTimersLoading: false, recentlyStopped: {}, timer: { running: false, notionPageId: null } });
  await useStore.getState().loadRunningTimers();
  assert.equal(useStore.getState().timer.running, false);
  useStore.setState({ isStarting: false });
});

test('an edit waiting behind another save still reaches its own entry after a switch', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  stillRunningInNotion(api);
  await settled();
  const update = api.updatePage;
  api.updatePage = async (...args) => { await new Promise((r) => setTimeout(r, 10)); return update(...args); };
  useStore.setState(runningState({ extraFieldDefs: twoFields, extraValues: { Client: 'Acme', People: '' } }));
  const first = useStore.getState().updateTimerDetails('Saved', { Client: 'Other' });
  const second = useStore.getState().updateTimerDetails('Typed just before', {});
  await new Promise((r) => setTimeout(r, 2));
  // The other timer happens to have the very description that was typed.
  useStore.setState((s) => ({ timer: { ...s.timer, notionPageId: 'p2' }, description: 'Typed just before' }));
  await Promise.all([first, second]);
  const titles = log.updated.filter((u) => u.properties.Name);
  assert.equal(titles.length, 1);
  assert.equal(titles[0].pageId, 'p1');
  assert.equal(useStore.getState().description, 'Typed just before');
});

test('a stop that a refresh noticed first still counts as stopped, so the new timer starts', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  useStore.setState(runningState());
  api.stopTimeEntry = async () => {
    useStore.setState({ timer: { running: false, notionPageId: null } });
    return { ok: true };
  };
  assert.equal(await useStore.getState()._stopActivePage(), true);
});

test('a field Notion refuses for good is marked, a failed connection is not', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  stillRunningInNotion(api);
  await settled();
  useStore.setState(runningState());
  api.updatePage = async () => { throw new Error('Client is not a property that exists.'); };
  assert.equal(await useStore.getState().updateTimerDetails('A', {}), false);
  assert.equal(useStore.getState().detailsRefused, true);
  api.updatePage = async () => { throw new Error('Network error reaching Notion: fetch failed'); };
  assert.equal(await useStore.getState().updateTimerDetails('A', {}), false);
  assert.equal(useStore.getState().detailsRefused, false);
});

test('a field Notion refuses does not take the others with it, and stops being asked for', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  stillRunningInNotion(api);
  await settled();
  const update = api.updatePage;
  api.updatePage = async (id, properties) => {
    if ('Client' in properties) throw new Error('Client is not a property that exists.');
    return update(id, properties);
  };
  // Client was renamed in Notion, so the database no longer has it.
  api.getDatabaseSchema = async () => ({ People: { type: 'rich_text' } });
  const state = runningState({ extraFieldDefs: [{ name: 'Client', type: 'rich_text', options: [], required: true }, { name: 'People', type: 'rich_text', options: [] }], extraValues: { Client: '', People: '' } });
  state.workspaces[0].extraProps = [{ propName: 'Client', required: true }, { propName: 'People' }];
  useStore.setState(state);
  assert.equal(await useStore.getState().updateTimerDetails('Saved', { Client: 'Acme', People: 'Ann' }), false);
  assert.equal(useStore.getState().detailsRefused, true);
  assert.deepEqual(log.updated.map((u) => Object.keys(u.properties)), [['People']]);
  assert.equal(useStore.getState().extraValues.People, 'Ann');
  assert.equal(useStore.getState().extraValues.Client, '');
  assert.deepEqual(useStore.getState().extraFieldDefs.map((d) => d.name), ['People']);
});

test('picking another timer first sends the edits typed for the one on screen', async () => {
  const { useStore, setPendingEditsSender } = await import('./useStore.js');
  const { api, log } = quietApi();
  stillRunningInNotion(api);
  await settled();
  useStore.setState(runningState());
  setPendingEditsSender(() => { useStore.getState().updateTimerDetails('Saved', { Client: 'Typed' }); });
  try {
    await useStore.getState().loadRunningTimer({ pageId: 'p2', title: 'B', startISO: '2026-12-04T08:00:00.000Z', workspaceId: 'ws1', propertyMap: {} });
    await settled();
    assert.deepEqual(log.updated.map((u) => u.pageId), ['p1']);
    assert.equal(useStore.getState().timer.notionPageId, 'p2');
    // The same timer again: nothing to hand over.
    await useStore.getState().loadRunningTimer({ pageId: 'p2', title: 'B', startISO: '2026-12-04T08:00:00.000Z', workspaceId: 'ws1', propertyMap: {} });
    assert.equal(log.updated.length, 1);
  } finally {
    setPendingEditsSender(null);
    clearInterval(useStore.getState().timer.tickInterval);
    useStore.setState({ timer: { running: false, notionPageId: null } });
  }
});

// ---- Second audit round ----

test('a synced setting is saved together with the date that gets it sent', async () => {
  const { useStore } = await import('./useStore.js');
  const { log } = quietApi();
  useStore.setState(idleState({ workspaces: [wsOf('a')], syncEnabled: false, settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1 }));
  const s = useStore.getState();
  const changes = [
    ['workspaces', () => s.updateWorkspace(wsOf('a', { name: 'New' }))],
    ['theme', () => s.setTheme('dark')],
    ['locale', () => s.setLocale('en')],
    ['dateFormat', () => s.setDateFormat('ymd')],
    ['timeFormat', () => s.setTimeFormat('24h')],
    ['showNotionLink', () => s.setShowNotionLink(false)],
    ['showArchiveAction', () => s.setShowArchiveAction(false)],
  ];
  for (const [field, change] of changes) {
    log.saved.length = 0;
    await change();
    const writes = log.saved.filter((d) => field in d || 'settingsUpdatedAt' in d);
    assert.equal(writes.length, 1, field);
    assert.ok(field in writes[0] && writes[0].settingsUpdatedAt > T1, field);
  }
});

test('saving the workspace dialog keeps presets that came in from the phone while it was open', async () => {
  const { useStore } = await import('./useStore.js');
  quietApi();
  const preset = { id: 'p', name: 'Phone', extraValues: {} };
  useStore.setState(idleState({ syncEnabled: false, workspaces: [wsOf('a', { presets: [preset] })] }));
  await useStore.getState().updateWorkspace(wsOf('a', { name: 'Renamed', presets: [] }));
  assert.deepEqual(useStore.getState().workspaces.map((w) => [w.name, w.presets]), [['Renamed', [preset]]]);
  // Removed on the phone meanwhile: the edit keeps it.
  useStore.setState({ workspaces: [] });
  await useStore.getState().updateWorkspace(wsOf('a', { name: 'Again' }));
  assert.deepEqual(useStore.getState().workspaces.map((w) => w.name), ['Again']);
});

test('a push is remembered under the date the server stored it with', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  api.getSyncedSettings = async () => ({ updatedAt: T1, workspaces: [wsOf('a')] });
  api.putSyncedSettings = async (payload) => ({ accepted: true, payload: { ...payload, updatedAt: T2 } });
  useStore.setState(idleState({ workspaces: [wsOf('a', { name: 'New' })], settingsUpdatedAt: '2031-01-01T00:00:00.000Z', lastSyncedUpdatedAt: T1, syncedSettings: { updatedAt: T1, workspaces: [wsOf('a')] } }));
  await useStore.getState().syncNow();
  const s = useStore.getState();
  assert.deepEqual([s.settingsUpdatedAt, s.lastSyncedUpdatedAt, s.syncedSettings.updatedAt], [T2, T2, T2]);
  assert.equal(log.saved.at(-1).settingsUpdatedAt, T2);
});

test('after updating from a version without a common copy, the first sync keeps one, so deletes stay deleted', async () => {
  const { useStore } = await import('./useStore.js');
  const { api, log } = quietApi();
  const server = fakeServer(api, { updatedAt: T1, workspaces: [wsOf('a'), wsOf('b')], theme: 'auto' });
  useStore.setState(idleState({ workspaces: [wsOf('a'), wsOf('b')], theme: 'auto', settingsUpdatedAt: T1, lastSyncedUpdatedAt: T1 }));
  await useStore.getState().syncNow();
  assert.equal(log.saved.at(-1).syncedSettings.updatedAt, T1);
  // Deleted here while the phone changed the theme.
  useStore.setState({ workspaces: [wsOf('a')], settingsUpdatedAt: T3 });
  server.stored = { ...server.stored, updatedAt: T2, theme: 'dark' };
  await useStore.getState().syncNow();
  assert.deepEqual(server.stored.workspaces.map((w) => w.id), ['a']);
  assert.equal(server.stored.theme, 'dark');
});

test('deleting the synced copy waits for a push that is on its way', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const order = [];
  let arrive;
  api.getSyncedSettings = async () => null;
  api.putSyncedSettings = (payload) => new Promise((resolve) => { arrive = () => { order.push('put'); resolve({ accepted: true, payload }); }; });
  api.deleteSyncedSettings = async () => { order.push('delete'); };
  useStore.setState(idleState({ workspaces: [wsOf('a')], settingsUpdatedAt: T2, lastSyncedUpdatedAt: null }));
  const sync = useStore.getState().syncNow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const removal = useStore.getState().deleteSyncedSettings();
  await new Promise((resolve) => setTimeout(resolve, 0));
  arrive();
  await Promise.all([sync, removal]);
  assert.deepEqual(order, ['put', 'delete']);
  const s = useStore.getState();
  assert.deepEqual([s.syncEnabled, s.lastSyncedUpdatedAt, s.syncedSettings], [false, null, null]);
});

test('stopping a timer from the list keeps a start that was changed in Notion meanwhile', async () => {
  const { useStore } = await import('./useStore.js');
  const { api } = quietApi();
  const { toNotionDateTime } = await import('../lib/format.js');
  const stopped = [];
  api.stopTimeEntry = async (params) => { stopped.push(params); };
  const changed = new Date(Date.now() - 3 * 3600e3);
  changed.setSeconds(0, 0);
  api.getPageProperties = async () => ({ Date: { date: { start: toNotionDateTime(changed) } } });
  useStore.setState(idleState({ workspaces: [wsOf('a', { roundingMinutes: 0 })] }));
  const timer = { pageId: 'x', workspaceId: 'a', startISO: new Date(Date.now() - 3600e3).toISOString(), propertyMap: { timeEntryDateProp: 'Date' } };
  await useStore.getState().stopOtherRunningTimer(timer);
  assert.equal(stopped[0].startISO, toNotionDateTime(changed));
  // Not readable: it may have been stopped elsewhere by now, so nothing is written.
  api.getPageProperties = async () => { throw new Error('offline'); };
  await useStore.getState().stopOtherRunningTimer(timer);
  assert.equal(stopped.length, 1);
  assert.equal(useStore.getState().toasts.at(-1).type, 'error');
});

// ---- Changes on their way while something else happens ----
const quiet = async () => {
  const { useStore } = await import('./useStore.js');
  const { toNotionDateTime } = await import('../lib/format.js');
  const q = quietApi();
  await new Promise((r) => setTimeout(r, 30));
  q.log.saved.length = 0; q.log.stopped.length = 0; q.log.updated.length = 0;
  return { useStore, toNotionDateTime, ...q };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const min0 = (h) => new Date(Math.floor(Date.now() / 60000) * 60000 - h * 3600e3);
const ws1 = { id: 'ws1', name: 'Work', roundingMinutes: 0, timeEntriesDbId: 'db1', propertyMap: { timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusRunning: 'Running', timeEntryStatusDone: 'Done' } };

/** A page in Notion: reads answer quicker than writes, as the real API does. */
const fakePage = (api, start, patchMs = 40) => {
  const page = { start, end: null, status: 'Running' };
  api.getPageProperties = async () => { await wait(5); return { Date: { date: { start: page.start, end: page.end } }, Status: { status: { name: page.status } } }; };
  api.updatePage = async (_id, p) => { await wait(patchMs); page.start = p.Date.date.start; page.end = p.Date.date.end; };
  api.stopTimeEntry = async (p) => { await wait(20); page.start = p.startISO; page.end = p.endISO; page.status = 'Done'; };
  return page;
};

test('a new start typed and Stop clicked at once: the new start is stored', async () => {
  const { useStore, toNotionDateTime, api } = await quiet();
  const page = fakePage(api, toNotionDateTime(min0(2)), 15);
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} }));
  const edit = useStore.getState().updateStartTime(min0(4)); // blur of the field
  await useStore.getState().stopTimer();                     // the click that caused the blur
  await edit;
  assert.equal(page.start, toNotionDateTime(min0(4)));
});

test('a start that is saved slowly does not take the end time away', async () => {
  const { useStore, toNotionDateTime, api } = await quiet();
  const page = fakePage(api, toNotionDateTime(min0(2)), 80);
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} }));
  const edit = useStore.getState().updateStartTime(min0(4));
  await useStore.getState().stopTimer();
  await edit;
  assert.equal(page.status, 'Done');
  assert.ok(page.end, 'the entry is Done without an end time');
});

test('a start that could not be saved is still the one a later stop writes', async () => {
  const { useStore, toNotionDateTime, api } = await quiet();
  const page = fakePage(api, toNotionDateTime(min0(2)));
  api.updatePage = async () => { throw new Error('Network error reaching Notion: x'); };
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().updateStartTime(min0(4));
  assert.equal(useStore.getState().timer.startISO, toNotionDateTime(min0(4)));
  await useStore.getState().stopTimer();
  assert.equal(page.start, toNotionDateTime(min0(4)));
});

test('an entry already stopped elsewhere keeps its end time', async () => {
  const { useStore, toNotionDateTime, api } = await quiet();
  const page = fakePage(api, toNotionDateTime(min0(16)));
  page.end = toNotionDateTime(min0(15)); page.status = 'Done'; // stopped on the phone 15 h ago, PC asleep since
  const before = page.end;
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().stopTimer();
  assert.equal(page.end, before);
});

test('"Stop and start new" starts the new one, also while another timer runs in another workspace', async () => {
  const { useStore, api } = await quiet();
  const mk = (id) => ({ ...ws1, id, name: id, timeEntriesDbId: 'db-' + id, extraProps: [{ propName: 'Client' }] });
  const created = [];
  api.createTimeEntry = async (p) => { created.push(p); return { pageId: 'new' }; };
  api.getDatabaseSchema = async () => { await wait(20); return { Client: { type: 'rich_text' } }; };
  api.fetchRunningTimers = async (db) => { await wait(3); return db === 'db-C' ? [{ pageId: 'other', title: 'Other', startISO: min0(1).toISOString() }] : []; };
  const st = runningState({ workspaces: [mk('A'), mk('B'), mk('C')], selectedWorkspaceId: 'A', recentlyStopped: {}, runningTimersLoading: false });
  st.timer.workspaceId = 'A';
  useStore.setState(st);
  // Timer.jsx: useEffect(() => loadRunningTimers(), [timer.running])
  let was = true;
  const un = useStore.subscribe((s) => { if (s.timer.running !== was) { was = s.timer.running; s.loadRunningTimers(); } });
  await useStore.getState().applyPreset('B', { id: 'p', name: 'P', pageTitle: 'Preset title' });
  useStore.getState().onConfirmAlreadyRunning();
  await wait(250); un();
  const s = useStore.getState();
  clearInterval(s.timer.tickInterval);
  assert.deepEqual(created.map((c) => [c.dbId, c.title]), [['db-B', 'Preset title']]);
});

test('a description typed while the timer is starting is kept and saved', async () => {
  const { useStore, api, log } = await quiet();
  api.createTimeEntry = async () => { await wait(20); return { pageId: 'n4' }; };
  useStore.setState(runningState({ workspaces: [{ ...ws1, propertyMap: { ...ws1.propertyMap, timeEntryTitleProp: 'Name' } }], description: '', extraFieldDefs: [], extraValues: {}, timer: { running: false, notionPageId: null } }));
  const p = useStore.getState().startTimer();
  await wait(5);
  useStore.getState().setDescription('Typed after Start');
  await p;
  assert.equal(useStore.getState().typedWhileStarting.description, 'Typed after Start');
  await wait(20);
  const s = useStore.getState(); clearInterval(s.timer.tickInterval);
  assert.equal(s.description, 'Typed after Start');
  assert.equal(log.updated.length, 1);
});

test('the Retry of an old failed stop leaves another timer alone', async () => {
  const { useStore, api, log } = await quiet();
  const ok = api.stopTimeEntry;
  api.getPageProperties = async () => ({});
  api.stopTimeEntry = async () => { throw new Error('Network error reaching Notion: x'); };
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {}, toasts: [] }));
  await useStore.getState().stopTimer();
  api.stopTimeEntry = ok;
  const retry = useStore.getState().toasts.find((x) => x.action);
  await useStore.getState().stopTimer(); // Stop button again: works
  assert.equal(useStore.getState().toasts.some((x) => x.action), false);
  const st = runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} });
  st.timer.notionPageId = 'p2';
  delete st.toasts;
  useStore.setState(st);
  await retry.action.run();
  assert.deepEqual(log.stopped.map((x) => x.pageId), ['p1']);
});

test('changing the start of an entry stopped elsewhere shows that, and keeps its end time', async () => {
  const { useStore, toNotionDateTime, api, log } = await quiet();
  const page = fakePage(api, toNotionDateTime(min0(3)));
  page.end = toNotionDateTime(min0(2)); page.status = 'Done';
  const before = { ...page };
  useStore.setState(runningState({ workspaces: [ws1], extraFieldDefs: [], extraValues: {} }));
  await useStore.getState().updateStartTime(min0(4));
  assert.deepEqual(page, before);
  assert.equal(useStore.getState().timer.running, false);
  assert.ok(log.saved.some((saved) => saved.activeTimer === null));
});
