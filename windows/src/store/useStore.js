import { create } from 'zustand';
import { computeStartTime, computeEndTime } from '../lib/rounding.js';
import { alreadyStopped, startForStop } from '../lib/stopStart.js';
import { toNotionDateTime, parseNotionDate, fallbackDescription, isFallbackDescription, addDays } from '../lib/format.js';
import { t, setLocale } from '../lib/i18n.js';
import { errorMessage, isPageDeletedError, isRefusedEdit, isSignInCancelled } from '../lib/errors.js';
import { withPresetTitles, needsPresetTitles } from '../lib/presets.js';
import { isFarAhead, mergeBase, mergeSettings, nextStamp, sameSettings, syncDecision } from '../lib/syncDecision.js';
import { countMissingExtraProps } from '../lib/schema.js';
import { WRITABLE_EXTRA_TYPES, emptyValueFor, buildPropertyValue, parsePropertyValue, coerceInputValue, isNotionHostedFile } from '../lib/notionValues.js';

const api = window.notionAPI;

// Set once applyTheme has subscribed to OS light/dark changes.
let followingSystemTheme = false;

const idleTimer = {
  running: false,
  notionPageId: null,
  roundedStart: null,
  startISO: null,
  rawStart: null,
  propertyMap: null,
  elapsedSeconds: 0,
  tickInterval: null,
  // The start was changed here and Notion doesn't have it yet.
  startUnsaved: false,
};

// ---- Migration from the pre-workspace schema ----

const migratePropertyMap = (old) => {
  if (!old) return {};
  if (old.timeEntryTitleProp !== undefined) return old;
  return {
    timeEntryTitleProp: old.tijdsTitleProp ?? '',
    timeEntryDateProp: old.tijdsTijdProp ?? '',
    timeEntryStatusProp: old.tijdsStatusProp ?? '',
    timeEntryStatusRunning: old.tijdsStatusRunning ?? '',
    timeEntryStatusDone: old.tijdsStatusDone ?? '',
    timeEntryRelationProp: old.tijdsRelationProp ?? '',
  };
};

const migrateActiveTimer = (at) => {
  if (!at) return null;
  if (at.workspaceId !== undefined) return at;
  return {
    notionPageId: at.notionPageId,
    roundedStart: at.roundedStart,
    rawStart: at.rawStart,
    workspaceId: at.projectId ?? null,
    projectId: at.deelprojectId ?? null,
    projectName: at.deelprojectName ?? '',
    description: at.description ?? '',
    propertyMap: migratePropertyMap(at.propertyMap),
  };
};

/** Keeps the running timer in the settings file as it is in the store now, for the next start of the app. */
function saveActiveTimer(get, projectName = '') {
  const { timer, selectedWorkspaceId, selectedProjectId, description, extraValues } = get();
  api.saveSettings({
    activeTimer: {
      notionPageId: timer.notionPageId,
      roundedStart: timer.startISO,
      rawStart: timer.rawStart?.toISOString?.() ?? timer.startISO,
      workspaceId: timer.workspaceId ?? selectedWorkspaceId,
      projectId: selectedProjectId,
      projectName,
      description,
      propertyMap: timer.propertyMap,
      extraValues,
      ...(timer.startUnsaved && { startUnsaved: true }),
    },
  });
}

// How long a locally-stopped timer is hidden from the running-timer list while
// Notion's query catches up.
const RECENTLY_STOPPED_TTL_MS = 60_000;

// pageId -> when it was started on this device. The same lag works the other
// way: a page created a moment ago can be missing from the running-timer query,
// which read as "stopped elsewhere" and cleared the timer that was just started.
const recentlyStarted = new Map();
const wasJustStarted = (pageId) => {
  const ts = recentlyStarted.get(pageId);
  if (ts === undefined) return false;
  if (Date.now() - ts < RECENTLY_STOPPED_TTL_MS) return true;
  recentlyStarted.delete(pageId);
  return false;
};

// ---- One Notion account at a time ----
//
// Signing in to another Notion account replaces the workspaces, running timer and sync times in
// the settings file with that account's own (electron/accountData.cjs). The store follows:
// everything it holds of the previous account is dropped at once, then the settings are read
// again. Work that was under way for the previous account must not land in the new state, and
// nothing new starts until the new settings are in.

// Goes up at every switch. An action remembers it when it starts and stops when it has changed.
let accountEpoch = 0;
// The reload of the settings after a switch, while it is under way.
let accountReload = null;

// The last sync that was started, and whether the server's copy is being deleted (deleteSyncedSettings).
let syncUnderWay = Promise.resolve();
let deletingSynced = false;

/** Brings stored workspaces up to the current shape (extra fields as objects, rounding in minutes, preset titles). */
function normalizeWorkspaces(rawWorkspaces) {
  return (rawWorkspaces || []).map((ws) => {
    const extraProps = (ws.extraProps || []).map((ep) =>
      typeof ep === 'string' ? { propName: ep, defaultValue: null } : ep
    );
    const roundingMinutes =
      ws.roundingMinutes !== undefined
        ? ws.roundingMinutes
        : ws.roundingEnabled === false
        ? 0
        : 15;
    return withPresetTitles({ ...ws, extraProps, roundingMinutes });
  });
}

/** Everything in the store that belongs to the signed-in Notion account, as a new account starts. */
const emptyAccountState = () => ({
  workspaces: [],
  settingsUpdatedAt: null,
  lastSyncedUpdatedAt: null,
  syncedSettings: null,
  sentSettings: null,
  syncing: false,
  syncError: null,
  selectedWorkspaceId: null,
  selectedProjectId: null,
  description: '',
  extraFieldDefs: [],
  extrasLoading: false,
  extrasMissing: 0,
  extrasFailed: false,
  extrasIncomplete: false,
  extrasUnreadFor: null,
  extraValues: {},
  timer: { ...idleTimer },
  runningTimers: [],
  runningTimersLoading: false,
  recentlyStopped: {},
  recentEntries: [],
  recentEntriesLoading: false,
  recentEntriesFailed: false,
  deleteConfirm: null,
  deletedPageInfo: null,
  showAlreadyRunningWarning: false,
  pendingStartAction: null,
  preparingStart: false,
  typedWhileStarting: null,
  isStarting: false,
  isStopping: false,
});

/** How long after a settings change it is synced, so a few changes in a row go out together. */
const SYNC_AFTER_CHANGE_MS = 2000;
let changeSyncTimer = null;

// Writes of the running entry's details go out one at a time, so an earlier value never lands last.
let detailsSave = Promise.resolve();
// Goes up when such a write is asked for and when it is done, so a read of the entry that overlapped
// one is recognised: it can hold the values from before it.
let detailsChanges = 0;
// Every write of an entry's start or end goes through this one queue, whichever button asked for
// it: a start is written with an empty end time and would otherwise take away an end written at the
// same moment. A job gets the entry it is for at the click and finishes for that entry, also when
// another timer is on screen by then; only what is on screen depends on the timer shown.
let entryWrites = Promise.resolve();
/** Runs `job` after every earlier start or end write. */
function inEntryOrder(job) {
  const run = entryWrites.then(job);
  entryWrites = run.catch(() => {});
  return run;
}
// pageId -> the start picked here that Notion doesn't have yet. Kept while another timer is shown.
const unsavedStarts = new Map();

let toastSeq = 0;
// React StrictMode deliberately runs mount effects twice in development. Keep
// initialization process-wide so that this does not register duplicate tray
// listeners or start multiple auto-refresh intervals.
let initialized = false;
// The in-flight loadExtraFields() of the selected workspace, so a start can
// wait for its field definitions.
let extrasLoadPromise = null;

// Edits to the running entry that the timer view has not written to Notion yet (a description
// still being typed, an extra field inside its save delay) live in that view. It registers a
// function here that writes them, so every way of stopping can save them first.
let pendingEditsFlusher = null;
/** Registers (or, with null, removes) the function that writes the timer view's unsaved edits. */
export function setPendingEditsFlusher(flusher) {
  pendingEditsFlusher = typeof flusher === 'function' ? flusher : null;
}

// The same view also registers a function that returns those unsaved values
// ({ description, extraValues }), so the required-field check before stopping looks at what
// is on screen, not at what was last saved.
let pendingEditsReader = null;

// And one that sends its unsaved edits off without waiting, for a switch to another timer.
let pendingEditsSender = null;
/** Registers (or, with null, removes) the function that sends the timer view's unsaved edits at once. */
export function setPendingEditsSender(sender) {
  pendingEditsSender = typeof sender === 'function' ? sender : null;
}

/** Registers (or, with null, removes) the function that returns the timer view's unsaved values. */
export function setPendingEditsReader(reader) {
  pendingEditsReader = typeof reader === 'function' ? reader : null;
}

/**
 * Why a running entry may not be stopped yet: the translation key of the message to show, or
 * null when it may. A workspace can require a description, and extra fields can be required.
 */
export function stopBlockedReason({ descriptionRequired, description, extraFieldDefs, extraValues }) {
  if (descriptionRequired && !(description ?? '').trim()) return 'toastDescriptionBeforeStopping';
  const missingRequired = (extraFieldDefs || []).some(
    (def) => def.required && buildPropertyValue(def.type, extraValues?.[def.name]) === null
  );
  return missingRequired ? 'toastRequiredBeforeStopping' : null;
}

/**
 * The input definitions for a workspace's extra properties: the live Notion type of each
 * configured property plus the options it can be set to. Used by the timer form and the
 * preset editor. `missing` counts configured fields the app can't show (lib/schema.js).
 * Throws when the database can't be read. When only the options of a field can't, that field has
 * none and `optionsError` says why: the entry can still be started and stopped.
 */
export async function fetchExtraFieldDefs(workspace) {
  if (!(workspace?.extraProps?.length)) return { defs: [], missing: 0 };
  const schema = await api.getDatabaseSchema(workspace.timeEntriesDbId);
  let users = null;
  let optionsError = null;
  const options = (load) => load().catch((err) => {
    optionsError = err;
    return [];
  });
  const defs = [];
  for (const { propName: name, required } of workspace.extraProps) {
    const prop = schema?.[name];
    if (!prop || !WRITABLE_EXTRA_TYPES.includes(prop.type)) continue;
    const def = { name, type: prop.type, options: [], required: !!required };
    if (prop.type === 'select' || prop.type === 'multi_select' || prop.type === 'status') {
      def.options = (prop[prop.type]?.options ?? []).map((o) => ({ name: o.name }));
    } else if (prop.type === 'people') {
      users = users ?? (await options(() => api.listUsers()));
      def.options = users;
    } else if (prop.type === 'relation' && prop.relation?.database_id) {
      def.options = await options(() => api.fetchDatabasePages(prop.relation.database_id));
    }
    defs.push(def);
  }
  return { defs, missing: countMissingExtraProps(workspace.extraProps, schema, WRITABLE_EXTRA_TYPES), optionsError };
}

export const useStore = create((set, get) => ({
  // Settings
  /** False until the stored settings have been read, so the setup screen doesn't flash at start. */
  settingsLoaded: false,
  /** Changes when another Notion account signs in. Open dialogs hold the previous one's data and close then. */
  accountEpoch: 0,
  /** The signed-in Notion workspace ({ workspaceName }), or null. The token stays in the main process. */
  notionAccount: null,
  /** True while the browser is open for "Sign in with Notion". */
  signingIn: false,
  workspaces: [],
  alwaysOnTop: true,
  startWithWindows: false,
  // Global toggles for the per-entry Notion actions on active/recent timers.
  showNotionLink: true,
  showArchiveAction: true,

  // Settings sync through the sign-in server. Device-only switch; on by default.
  syncEnabled: true,
  settingsUpdatedAt: null,
  lastSyncedUpdatedAt: null,
  /** The settings as they were when this device was last in step with the server (mergeSettings). */
  syncedSettings: null,
  /** Settings sent to the server while its answer isn't known (_sync). */
  sentSettings: null,
  syncing: false,
  syncError: null,

  // UI
  view: 'timer',
  toasts: [],
  isStarting: false,
  isStopping: false,
  theme: 'auto',
  showAlreadyRunningWarning: false,
  pendingStartAction: null,
  /** True from the click on a preset (or "play") until its timer runs, stopping the old one included. */
  preparingStart: false,
  /** What was typed while a timer was starting: { pageId, description, extraValues }, for its view. */
  typedWhileStarting: null,

  // Session state
  selectedWorkspaceId: null,
  selectedProjectId: null,
  description: '',
  extraFieldDefs: [],
  extrasLoading: false,
  /** True when Notion refused the last failed save of the running entry for good (isRefusedEdit). */
  detailsRefused: false,
  /** Configured extra fields the app can't show (missing in the schema or not writable). */
  extrasMissing: 0,
  extraValues: {},

  // Timer state
  timer: { ...idleTimer },

  // Running timers from Notion
  runningTimers: [],
  runningTimersLoading: false,
  // pageId -> timestamp of timers stopped locally. Notion's running-timer query
  // can briefly still return a just-stopped entry (replication lag); we ignore
  // those so the app doesn't re-adopt them (which would re-colour the tray icon).
  recentlyStopped: {},
  recentEntries: [],
  recentEntriesLoading: false,
  // True when the last load failed and there is nothing to show, so the list can say so.
  recentEntriesFailed: false,
  deleteConfirm: null,

  // Deleted-page dialog: { notionPageId, title, startISO }
  deletedPageInfo: null,

  setView: (view) => set({ view }),
  setDescription: (description) => set({ description }),
  setExtraValue: (name, value) =>
    set((s) => ({ extraValues: { ...s.extraValues, [name]: value } })),

  getRoundingMinutes: () => {
    const ws = get().workspaces.find((w) => w.id === get().selectedWorkspaceId);
    return ws?.roundingMinutes ?? 15;
  },

  addToast: (toast) => {
    const id = ++toastSeq;
    set((state) => ({ toasts: [...state.toasts, { id, ...toast }] }));
    if (!toast.sticky) {
      setTimeout(() => get().dismissToast(id), 6000);
    }
    return id;
  },
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  /** A new version is downloaded: offer to restart now (otherwise it installs when the app quits). */
  showUpdateReady: (version) => {
    if (typeof version !== 'string' || !version) return;
    if (get().toasts.some((toast) => toast.updateVersion === version)) return;
    get().addToast({
      type: 'success',
      sticky: true,
      updateVersion: version,
      message: t('updateReady').replace('{version}', version),
      action: { label: t('btnRestartToUpdate'), run: () => api.installUpdate() },
    });
  },

  // ---- Init / settings ----

  init: async () => {
    if (initialized) return;
    initialized = true;

    const settings = await api.getSettings();
    const notionAccount = (await api.getNotionAccount?.()) ?? null;

    const hasLegacy =
      (settings.projects?.length ?? 0) > 0 && !(settings.workspaces?.length);
    const rawWorkspaces = hasLegacy
      ? settings.projects.map((p) => ({
          id: p.id,
          name: p.name,
          timeEntriesDbId: p.tijdsregistratiesDbId,
          projectsDbId: p.deelprojectenDbId,
          roundingEnabled: settings.roundingEnabled ?? true,
          propertyMap: migratePropertyMap(p.propertyMap),
        }))
      : settings.workspaces ?? [];

    const workspaces = normalizeWorkspaces(rawWorkspaces);

    const lastUsedWorkspaceId =
      settings.lastUsedWorkspaceId ?? settings.lastUsedProjectId ?? null;
    const activeTimer = migrateActiveTimer(settings.activeTimer);

    const needsMigrationSave =
      hasLegacy ||
      settings.projects !== undefined ||
      rawWorkspaces.some(
        (ws) =>
          ws.roundingMinutes === undefined ||
          (ws.extraProps || []).some((ep) => typeof ep === 'string') ||
          needsPresetTitles(ws)
      );
    if (needsMigrationSave) {
      // The tray menu lists preset titles, so it's rebuilt once they're on disk.
      Promise.resolve(api.saveSettings({
        workspaces,
        lastUsedWorkspaceId,
        activeTimer,
        projects: undefined,
        lastUsedProjectId: undefined,
        roundingEnabled: undefined,
      })).then(() => api.notifySettingsChanged?.());
    }

    // Settings used to sync through a Notion page; they now sync through the sign-in server.
    // The page is no longer read. "Last synced" referred to that page, so it is forgotten too.
    const oldSyncPage = settings.syncPageId !== undefined;
    if (oldSyncPage) {
      api.saveSettings({
        syncPageId: undefined,
        syncPageTitle: undefined,
        syncPageUrl: undefined,
        lastSyncedUpdatedAt: undefined,
        syncedSettings: undefined,
        sentSettings: undefined,
      });
    }

    const activeLocale = settings.locale || 'system';
    setLocale(activeLocale);

    set({
      settingsLoaded: true,
      notionAccount,
      workspaces,
      alwaysOnTop: settings.alwaysOnTop !== false,
      startWithWindows: settings.startWithWindows === true,
      showNotionLink: settings.showNotionLink !== false,
      showArchiveAction: settings.showArchiveAction !== false,
      theme: settings.theme || 'auto',
      locale: activeLocale,
      dateFormat: settings.dateFormat || 'DD/MM/YYYY',
      timeFormat: settings.timeFormat || '24h',
      syncEnabled: settings.syncEnabled !== false,
      settingsUpdatedAt: settings.settingsUpdatedAt || null,
      lastSyncedUpdatedAt: oldSyncPage ? null : settings.lastSyncedUpdatedAt || null,
      syncedSettings: oldSyncPage ? null : settings.syncedSettings || null,
      sentSettings: oldSyncPage ? null : settings.sentSettings || null,
    });

    // Signed out elsewhere (Settings) or Notion no longer accepts the sign-in.
    // Or signed in to another Notion account: its settings replace the previous account's.
    // Before anything below asks Notion something: the answer can be that the sign-in expired.
    api.onAuthChanged?.(({ account, reason, accountChanged }) => {
      if (accountChanged) get().switchedAccount().catch(() => {});
      set({ notionAccount: account ?? null });
      if (reason === 'expired') {
        get().addToast({ type: 'error', message: t('toastSignInExpired'), sticky: true });
      }
    });

    if (!notionAccount || !workspaces.length) {
      set({ view: 'settings' });
    }

    if (activeTimer && activeTimer.notionPageId) {
      set({ description: activeTimer.description || '', view: 'timer' });
      // The timer first and its form's fields after it: until it runs, a preset would start a second one.
      const fields = activeTimer.workspaceId ? get().selectWorkspace(activeTimer.workspaceId, activeTimer) : null;
      get().beginTicking({
        pageId: activeTimer.notionPageId,
        workspaceId: activeTimer.workspaceId || null,
        roundedStart: new Date(activeTimer.roundedStart),
        startISO: activeTimer.roundedStart,
        rawStart: new Date(activeTimer.rawStart || activeTimer.roundedStart),
        propertyMap: activeTimer.propertyMap,
        startUnsaved: activeTimer.startUnsaved === true,
      });
      await fields;
    } else if (lastUsedWorkspaceId) {
      const exists = workspaces.some((w) => w.id === lastUsedWorkspaceId);
      if (exists) get().selectWorkspace(lastUsedWorkspaceId);
    }

    if (notionAccount && workspaces.length) {
      get().loadRunningTimers();
      get().loadRecentEntries();
    }

    if (notionAccount && settings.syncEnabled !== false) {
      get().syncNow();
    }

    get().applyTheme();

    // Tray preset shortcuts
    if (api.onTrayApplyPreset) {
      api.onTrayApplyPreset(({ workspaceId, preset }) => {
        get().applyPreset(workspaceId, preset);
      });
    }

    // 60s auto-refresh
    setInterval(() => {
      const s = get();
      // The settings of a newly signed-in account are still being read.
      if (accountReload) return;
      if (s.notionAccount && s.workspaces.length) {
        get().loadRunningTimers();
        get().loadRecentEntries();
      }
      if (s.notionAccount && s.syncEnabled) {
        get().syncNow();
      }
    }, 60_000);
  },

  /** "Sign in with Notion": opens the browser and waits until the user is back. */
  signIn: async () => {
    if (get().signingIn) return;
    set({ signingIn: true });
    try {
      const notionAccount = await api.signIn();
      set({ notionAccount });
      get().addToast({ type: 'success', message: t('toastSignedIn').replace('{workspace}', notionAccount?.workspaceName || 'Notion') });
      // Another account than before: its own settings first, then load and sync with those.
      if (accountReload) await accountReload.catch(() => {});
      get().refreshAll();
    } catch (err) {
      if (!isSignInCancelled(err)) {
        get().addToast({ type: 'error', message: `${t('toastSignInFailed')}: ${errorMessage(err)}` });
      }
    } finally {
      set({ signingIn: false });
    }
  },

  cancelSignIn: () => api.cancelSignIn(),

  /**
   * Another Notion account signed in (the main process has already put its settings in the
   * settings file). Drops everything of the previous account from the store straight away:
   * its workspaces, running timer, lists, unsaved form values and sync times. Then reads the
   * new account's settings, with its theme, language and formats when it was used here before.
   * This PC's own window options stay. Resolves when the new settings are in.
   */
  switchedAccount: () => {
    accountEpoch += 1;
    const epoch = accountEpoch;
    const previousInterval = get().timer.tickInterval;
    if (previousInterval) clearInterval(previousInterval);
    recentlyStarted.clear();
    unsavedStarts.clear();
    extrasLoadPromise = null;
    // A failed stop can't be tried again: its entry is in the other account's Notion.
    set({ ...emptyAccountState(), accountEpoch: epoch, toasts: get().toasts.filter((toast) => !toast.stopOf) });
    api.setTimerRunning?.(false);

    const reload = (async () => {
      try {
        const settings = await api.getSettings();
        if (epoch !== accountEpoch) return;
        // A save of the previous account's running timer that was already on its way.
        if (settings.activeTimer) api.saveSettings({ activeTimer: null });
        const workspaces = normalizeWorkspaces(settings.workspaces);
        set({
          workspaces,
          settingsUpdatedAt: settings.settingsUpdatedAt || null,
          lastSyncedUpdatedAt: settings.lastSyncedUpdatedAt || null,
          syncedSettings: settings.syncedSettings || null,
          sentSettings: settings.sentSettings || null,
          ...Object.fromEntries(PREFERENCE_FIELDS.filter((key) => settings[key] != null).map((key) => [key, settings[key]])),
          view: workspaces.length ? get().view : 'settings',
        });
        if (settings.locale) setLocale(settings.locale);
        get().applyTheme();
        // The tray menu lists the presets.
        api.notifySettingsChanged?.();
        const last = settings.lastUsedWorkspaceId;
        if (last && workspaces.some((w) => w.id === last)) get().selectWorkspace(last);
      } finally {
        if (accountReload === reload) accountReload = null;
      }
    })();
    accountReload = reload;
    return reload;
  },

  signOut: async () => {
    await api.signOut();
    set({ notionAccount: null });
    get().addToast({ type: 'success', message: t('toastSignedOut') });
  },

  /**
   * Changes synced settings (workspaces with their presets, theme, language, formats, the
   * Notion-action toggles). The date of the change is what tells syncNow() there is something to
   * send, so it is always stored in the same write as the change. `extra` is saved with it but
   * isn't synced. The store first, the file after: with the store last, an account switch or a
   * sync during the write was overwritten with what was there before it.
   */
  _saveSynced: async (changes, extra = {}) => {
    const settingsUpdatedAt = nextStamp(Date.now(), get().settingsUpdatedAt, get().lastSyncedUpdatedAt);
    set({ ...changes, settingsUpdatedAt });
    get()._syncSoon();
    await api.saveSettings({ ...changes, ...extra, settingsUpdatedAt });
  },

  /** Syncs a moment after the last settings change instead of at the next minute. */
  _syncSoon: () => {
    clearTimeout(changeSyncTimer);
    changeSyncTimer = setTimeout(() => get().syncNow(), SYNC_AFTER_CHANGE_MS);
    changeSyncTimer.unref?.();
  },

  /** Takes a changed workspace list. */
  _saveWorkspaces: async (workspaces, extra = {}) => {
    const epoch = accountEpoch;
    await get()._saveSynced({ workspaces }, extra);
    if (epoch === accountEpoch) api.notifySettingsChanged?.();
  },

  addWorkspace: (workspace) => get()._saveWorkspaces([...get().workspaces, workspace]),

  /**
   * Saves a workspace edited in its dialog. `opened` is that workspace as it was when the dialog
   * opened: what a sync brought in meanwhile and wasn't changed in the dialog stays, by the same
   * rules as a merge of two devices. Removed on another device meanwhile: the edit keeps it, as in
   * a merge. Same as Android.
   */
  updateWorkspace: async (updatedWorkspace, opened) => {
    const { workspaces } = get();
    const known = workspaces.some((w) => w.id === updatedWorkspace.id);
    await get()._saveWorkspaces(
      known
        ? workspaces.map((w) => (w.id === updatedWorkspace.id ? mergeEditedWorkspace(opened, updatedWorkspace, w) : w))
        : [...workspaces, updatedWorkspace]
    );
    if (get().selectedWorkspaceId === updatedWorkspace.id) {
      get().selectWorkspace(updatedWorkspace.id);
    }
  },

  moveWorkspace: async (id, direction) => {
    const workspaces = moved(get().workspaces, id, direction === 'up' ? -1 : 1);
    if (workspaces) await get()._saveWorkspaces(workspaces);
  },

  deleteWorkspace: async (workspaceId) => {
    const workspaces = get().workspaces.filter((w) => w.id !== workspaceId);
    const wasSelected = get().selectedWorkspaceId === workspaceId;
    if (wasSelected) set({ selectedWorkspaceId: null, selectedProjectId: null });
    await get()._saveWorkspaces(workspaces, wasSelected ? { lastUsedWorkspaceId: null } : {});
  },

  /**
   * Creates a preset (no `presetId`) at the end of the workspace's list, or replaces the
   * preset with that id in place, keeping its position. From the preset editor.
   */
  savePreset: async ({ workspaceId, presetId, name, pageTitle, extraValues }) => {
    // The title is what the preset chip shows, so it's required.
    if (!workspaceId || !name?.trim()) return;
    const preset = {
      id: presetId || Math.random().toString(36).substring(2, 9),
      name: name.trim(),
      pageTitle: (pageTitle || '').trim(),
      // A file kept in Notion has an address that stops working within the hour.
      extraValues: Object.fromEntries(Object.entries(extraValues || {}).filter(([, value]) => !isNotionHostedFile(value))),
    };
    await get()._editPresets(workspaceId, (presets) =>
      // One that was deleted on another device while it was edited here comes back with the edit.
      presets.some((p) => p.id === preset.id) ? presets.map((p) => (p.id === preset.id ? preset : p)) : [...presets, preset]
    );
  },

  deletePreset: (workspaceId, presetId) =>
    get()._editPresets(workspaceId, (presets) => presets.filter((p) => p.id !== presetId)),

  movePresetUp: (workspaceId, presetId) =>
    get()._editPresets(workspaceId, (presets) => moved(presets, presetId, -1)),

  movePresetDown: (workspaceId, presetId) =>
    get()._editPresets(workspaceId, (presets) => moved(presets, presetId, 1)),

  /** Changes one workspace's presets; `edit` returns the new list, or null for no change. */
  _editPresets: async (workspaceId, edit) => {
    const presets = edit(get().workspaces.find((w) => w.id === workspaceId)?.presets || []);
    if (!presets) return;
    await get()._saveWorkspaces(get().workspaces.map((w) => (w.id === workspaceId ? { ...w, presets } : w)));
  },

  toggleAlwaysOnTop: async (value) => {
    await api.setAlwaysOnTop(value);
    set({ alwaysOnTop: value });
  },

  toggleStartWithWindows: async (value) => {
    await api.setStartWithWindows(value);
    set({ startWithWindows: value });
  },

  setShowNotionLink: (value) => get()._saveSynced({ showNotionLink: value }),

  setShowArchiveAction: (value) => get()._saveSynced({ showArchiveAction: value }),

  setLocale: async (locale) => {
    setLocale(locale);
    await get()._saveSynced({ locale });
    // The tray menu is built in the main process and has its own copy of the
    // strings, so it has to be told the language changed.
    api.notifySettingsChanged?.();
  },

  setDateFormat: (dateFormat) => get()._saveSynced({ dateFormat }),

  setTimeFormat: (timeFormat) => get()._saveSynced({ timeFormat }),

  // ---- Workspace / project selection ----

  selectWorkspace: async (workspaceId, activeOverride = null) => {
    const state = get();
    const workspace = state.workspaces.find((w) => w.id === workspaceId);

    const active = activeOverride || (state.timer.running && state.timer.workspaceId === workspaceId
      ? { description: state.description, projectId: state.selectedProjectId, extraValues: state.extraValues }
      : null);

    const description = active ? (active.description || '') : '';
    const selectedProjectId = active ? (active.projectId || null) : null;
    const extraValues = active ? (active.extraValues || {}) : {};

    set({
      selectedWorkspaceId: workspaceId,
      selectedProjectId,
      description,
      extraFieldDefs: [],
      extraValues,
      extrasLoading: !!workspace && (workspace.extraProps?.length ?? 0) > 0,
      extrasMissing: 0,
      extrasFailed: false,
      extrasIncomplete: false,
      extrasUnreadFor: null,
    });
    api.saveSettings({ lastUsedWorkspaceId: workspaceId });
    if (!workspace) return;
    const promise = get().loadExtraFields(workspace);
    extrasLoadPromise = promise;
    await promise;
  },

  /**
   * Loads the inputs for the workspace's extra fields. When that fails `extrasFailed` says so:
   * "no fields" and "fields unknown" are not the same, and an entry started or stopped without
   * knowing them would lack its values (extraFieldsReady). `quiet` for a retry nobody asked for.
   */
  loadExtraFields: async (workspace, { quiet = false } = {}) => {
    if (!(workspace.extraProps?.length)) return;
    const epoch = accountEpoch;
    try {
      const { defs, missing, optionsError } = await fetchExtraFieldDefs(workspace);
      if (epoch !== accountEpoch || get().selectedWorkspaceId !== workspace.id) return;
      // What is in the form by now: values can have been read or typed since the load began.
      const extraValues = { ...get().extraValues };
      for (const def of defs) {
        if (extraValues[def.name] === undefined) {
          extraValues[def.name] = emptyValueFor(def.type);
        }
      }
      set({ extraFieldDefs: defs, extraValues, extrasLoading: false, extrasMissing: missing, extrasFailed: false, extrasIncomplete: !!optionsError });
      if (optionsError && !quiet) {
        get().addToast({ type: 'error', message: `${t('errorLoadingExtras')}: ${errorMessage(optionsError)}` });
      }
    } catch (err) {
      if (epoch !== accountEpoch || get().selectedWorkspaceId !== workspace.id) return;
      set({ extrasLoading: false, extrasFailed: true });
      if (!quiet) get().addToast({ type: 'error', message: `${t('errorLoadingExtras')}: ${errorMessage(err)}` });
    }
  },

  /** Loads the extra fields again when that failed before, for instance when the app started offline. */
  _retryExtraFields: async ({ quiet = false } = {}) => {
    const { extrasLoading, extrasFailed, extrasIncomplete, selectedWorkspaceId, workspaces } = get();
    if (extrasLoading || !(extrasFailed || extrasIncomplete)) return;
    const workspace = workspaces.find((w) => w.id === selectedWorkspaceId);
    if (!workspace) return;
    set({ extrasLoading: extrasFailed });
    const promise = get().loadExtraFields(workspace, { quiet });
    extrasLoadPromise = promise;
    await promise;
  },

  // ---- Timer ----

  /**
   * Starts a timer now, or at `startAt` (a Date) when the user picked a start time on the
   * idle screen for a timer they forgot to start. A time later than now is taken as
   * yesterday's. Anything else (a click event, no argument) starts now.
   * Resolves true once the timer runs, false when nothing was started.
   */
  startTimer: async (startAt) => {
    if (get().timer.running || get().isStarting) return false;
    set({ isStarting: true });

    // The field definitions decide which extra properties get written, so a
    // start fired while they are still loading (preset, tray/shortcut, recent
    // entry "play") waits for them; otherwise every extra value is silently
    // dropped from the new entry.
    const epoch = accountEpoch;
    const ready = await extraFieldsReady(get);
    if (epoch !== accountEpoch) return false;
    // Without the fields the entry would silently lack its values (a message says what is wrong).
    if (!ready) {
      set({ isStarting: false });
      return false;
    }
    const state = get();

    const workspace = state.workspaces.find((w) => w.id === state.selectedWorkspaceId);
    if (!workspace) {
      set({ isStarting: false });
      return false;
    }

    const now = new Date();
    let rawStart = startAt instanceof Date && !isNaN(startAt) ? startAt : now;
    // The same clock time yesterday; 24 hours back is an hour off when the clocks changed.
    if (rawStart > now) rawStart = addDays(rawStart, -1);
    const startISO = toNotionDateTime(rawStart);
    // An empty description becomes the start date on the Notion page; the
    // description input stays empty so nothing is pre-filled for the user.
    const description = state.description.trim();
    const title = description || fallbackDescription(rawStart, state.dateFormat);

    const extra = {};
    const extraValues = { ...state.extraValues };
    for (const def of state.extraFieldDefs) {
      // Copied from another entry: a file kept in Notion can't be linked from a second page.
      if (def.type === 'files' && isNotionHostedFile(extraValues[def.name])) extraValues[def.name] = '';
      const value = buildPropertyValue(def.type, extraValues[def.name]);
      if (value) extra[def.name] = value;
    }
    // A relation that is also an extra field has its value there; the project link would replace it.
    const relProp = workspace.propertyMap?.timeEntryRelationProp;
    const relationIsExtraField = state.extraFieldDefs.some((def) => def.name === relProp);
    const projectId = relationIsExtraField ? null : state.selectedProjectId;

    let pageId;
    try {
      ({ pageId } = await api.createTimeEntry({
        dbId: workspace.timeEntriesDbId,
        title,
        startISO,
        projectId,
        props: workspace.propertyMap,
        extra,
      }));
    } catch (err) {
      if (epoch !== accountEpoch) return false;
      set({ isStarting: false });
      state.addToast({ type: 'error', message: `${t('toastStartError')}: ${errorMessage(err)}` });
      // Notion may have made the entry although its answer never came: then it shows up here.
      get().loadRunningTimers();
      return false;
    }
    // Another Notion account signed in meanwhile: this entry is not that account's running timer.
    if (epoch !== accountEpoch) return false;
    recentlyStarted.set(pageId, Date.now());

    // Another workspace was picked while the entry was being made: back to the one it is in.
    if (get().selectedWorkspaceId !== workspace.id) {
      get().selectWorkspace(workspace.id, { description, projectId: state.selectedProjectId, extraValues });
    }
    // What was typed since the click isn't in the new entry yet: it is saved to it now.
    const since = get();
    const typedValues = Object.fromEntries(
      Object.entries(since.extraValues).filter(([name, value]) => state.extraFieldDefs.some((def) => def.name === name)
        && JSON.stringify(value) !== JSON.stringify(state.extraValues[name]) && JSON.stringify(value) !== JSON.stringify(extraValues[name]))
    );
    const typedDescription = since.description.trim();
    const typed = typedDescription !== description || Object.keys(typedValues).length > 0;
    set({
      description,
      extraValues,
      typedWhileStarting: typed ? { pageId, description: since.description, extraValues: typedValues } : null,
    });
    get().beginTicking({
      pageId,
      workspaceId: workspace.id,
      roundedStart: rawStart,
      startISO,
      rawStart,
      propertyMap: workspace.propertyMap,
    });
    set({ isStarting: false });
    saveActiveTimer(get);
    if (typed) get().updateTimerDetails(typedDescription, typedValues);
    get().loadRunningTimers();
    get().loadRecentEntries();
    return true;
  },

  /**
   * Starts a timer with what `prepare` puts in the form (a preset, a recent entry). While a timer
   * runs it asks first, and stops that one before preparing the new one. `prepare` gets a function
   * that tells whether another Notion account signed in meanwhile: what it then has is not that
   * account's. It returns false when there is nothing to start.
   */
  _startWith: async (prepare) => {
    const epoch = accountEpoch;
    const stale = () => epoch !== accountEpoch;
    const run = async (stopFirst) => {
      if (stale() || get().preparingStart || get().isStarting) return;
      // Until the new timer runs, a refresh must not put another running timer in the form.
      set({ preparingStart: true });
      try {
        if (stopFirst && !(await get()._stopActivePage())) return;
        if (stale() || (await prepare(stale)) === false || stale()) return;
        // Not started: the project of the entry or preset isn't shown in the form, so it must not
        // end up in whatever is started next.
        if (!(await get().startTimer()) && !stale() && !get().timer.running) set({ selectedProjectId: null });
      } finally {
        if (!stale()) set({ preparingStart: false });
      }
    };
    if (!get().timer.running) {
      await run(false);
      return;
    }
    set({
      // The dialog is part of the timer view; a preset picked from the tray or a shortcut
      // while Settings is open would otherwise raise it where nobody sees it.
      view: 'timer',
      showAlreadyRunningWarning: true,
      pendingStartAction: () => run(true),
    });
  },

  /**
   * Applies a preset: sets workspace, description, and extra values, then starts
   * the timer immediately.
   */
  applyPreset: (workspaceId, preset) =>
    get()._startWith(async (stale) => {
      if (get().selectedWorkspaceId !== workspaceId) {
        await get().selectWorkspace(workspaceId);
      }
      // A field load still in flight would reset extraValues when it lands,
      // wiping the preset's values merged in below.
      // And without knowing the fields its values can't be written.
      const ready = await extraFieldsReady(get);
      if (stale()) return;
      if (!ready) return false;
      // Another workspace was picked while the fields were loading (or this one is gone): the preset isn't for that one.
      if (get().selectedWorkspaceId !== workspaceId) return false;
      set({ description: preset.pageTitle || '', selectedProjectId: null });
      if (preset.extraValues && Object.keys(preset.extraValues).length > 0) {
        const types = Object.fromEntries(get().extraFieldDefs.map((def) => [def.name, def.type]));
        const values = Object.fromEntries(
          Object.entries(preset.extraValues).map(([name, value]) => [
            name,
            types[name] ? coerceInputValue(types[name], value) : value,
          ])
        );
        set({ extraValues: { ...get().extraValues, ...values } });
      }
    }),

  /**
   * "Play" on a recent entry: starts a new timer in the same workspace, with
   * the same description, connected project and extra field values as that
   * entry, but starting now, with no end. Mirrors applyPreset's flow, except
   * the project/extra values are read from the source Notion page (its own
   * schema-backed source of truth) rather than from a saved preset.
   */
  startFromRecentEntry: (entry) =>
    get()._startWith(async (stale) => {
      if (get().selectedWorkspaceId !== entry.workspaceId) {
        await get().selectWorkspace(entry.workspaceId);
      }
      const ready = await extraFieldsReady(get);
      if (stale()) return;
      if (!ready) return false;
      if (get().selectedWorkspaceId !== entry.workspaceId) return false;
      set({ selectedProjectId: null });

      const workspace = get().workspaces.find((w) => w.id === entry.workspaceId);
      // Bail out rather than starting an unrelated timer in whatever workspace
      // happens to still be selected.
      if (!workspace) return false;

      const description = isFallbackDescription(entry.title, new Date(entry.startISO), get().dateFormat)
        ? ''
        : entry.title;
      set({ description });

      try {
        const props = await api.getPageProperties(entry.pageId);
        if (stale()) return;
        if (get().selectedWorkspaceId !== entry.workspaceId) return false;
        const pm = workspace.propertyMap;
        const relProp = pm?.timeEntryRelationProp;
        const projectId = relProp ? parsePropertyValue('relation', props[relProp]) || null : null;

        set({ selectedProjectId: projectId });
        // Without the schema the entry's field values can't be read: the values
        // selectWorkspace() set stay as they are (a failed fetch is not "no values").
        const extraValues = await readExtraValues(workspace, props);
        if (stale()) return;
        if (get().selectedWorkspaceId !== entry.workspaceId) return false;
        if (extraValues) set({ extraValues });
      } catch {
        // Fall back to whatever selectWorkspace() already set (empty/active values),
        // the timer can still be started, just without the restored project/extras.
        if (get().selectedWorkspaceId !== entry.workspaceId) return false;
      }
    }),

  onConfirmAlreadyRunning: () => {
    set({ showAlreadyRunningWarning: false });
    const action = get().pendingStartAction;
    set({ pendingStartAction: null });
    if (action) action();
  },

  onCancelAlreadyRunning: () => {
    set({ showAlreadyRunningWarning: false, pendingStartAction: null });
  },

  // Only reachable while a timer is running; stops it (via the confirmation
  // dialog) and drops back to the idle form so a fresh timer can be composed.
  onPlusButtonClicked: () => {
    if (!get().timer.running) return;
    set({
      showAlreadyRunningWarning: true,
      pendingStartAction: async () => {
        const stopped = await get()._stopActivePage();
        if (!stopped) return;
        get().loadRunningTimers();
        get().loadRecentEntries();
      }
    });
  },

  /** Shows a running entry's clock. `workspaceId` is the entry's own, whatever the form shows. */
  beginTicking: ({ pageId, workspaceId, roundedStart, startISO, rawStart, propertyMap, startUnsaved = false }) => {
    // Starting/restoring a timer replaces the existing ticker. This is also a
    // safety net for callers switching directly between running entries.
    const previousInterval = get().timer.tickInterval;
    if (previousInterval) clearInterval(previousInterval);
    if (startUnsaved) unsavedStarts.set(pageId, startISO);
    const tickInterval = setInterval(() => {
      set((s) => ({
        timer: {
          ...s.timer,
          elapsedSeconds: Math.floor((Date.now() - s.timer.rawStart.getTime()) / 1000),
        },
      }));
    }, 1000);
    set({
      timer: {
        running: true,
        notionPageId: pageId,
        roundedStart,
        startISO,
        rawStart,
        propertyMap,
        startUnsaved,
        elapsedSeconds: Math.floor((Date.now() - rawStart.getTime()) / 1000),
        tickInterval,
        workspaceId,
      },
    });
    const ws = get().workspaces.find((w) => w.id === workspaceId);
    api.setTimerRunning(true, ws?.color?.trim() || null);
  },

  /**
   * Moves the running entry's start. Resolves false when nothing was changed: the time is the
   * one it already has, or it lies in the future (a message says so).
   */
  updateStartTime: async (newStart) => {
    const state = get();
    if (!state.timer.running || state.isStopping || state.preparingStart) return false;
    if (!(newStart instanceof Date) || isNaN(newStart)) return false;
    const startISO = toNotionDateTime(newStart);
    if (startISO === state.timer.startISO) return false;
    if (newStart.getTime() > Date.now()) {
      get().addToast({ type: 'error', message: t('toastStartInFuture') });
      return false;
    }
    const pm = state.timer.propertyMap;
    set((s) => ({
      timer: {
        ...s.timer,
        roundedStart: newStart,
        startISO,
        rawStart: newStart,
        // Until Notion has it, a stop writes this start, whatever Notion says.
        startUnsaved: true,
        elapsedSeconds: Math.max(0, Math.floor((Date.now() - newStart.getTime()) / 1000)),
      },
    }));
    saveActiveTimer(get);

    if (!pm?.timeEntryDateProp) return true;
    unsavedStarts.set(state.timer.notionPageId, startISO);
    const epoch = accountEpoch;
    await inEntryOrder(() => writeStart(set, get, state.timer, startISO, epoch)).catch(() => {});
    return true;
  },

  /**
   * Writes the timer view's unsaved edits to Notion (see setPendingEditsFlusher). Resolves
   * false when they couldn't be saved (a toast says why), so the caller leaves the entry running.
   */
  flushPendingEdits: async () => {
    if (!pendingEditsFlusher) return true;
    return (await pendingEditsFlusher()) !== false;
  },

  /**
   * The required-field check every way of stopping shares (the Stop button, the tray's "Stop
   * timer", "Stop and start new", Retry). Returns true when the running entry may be stopped.
   * Otherwise the entry stays running, the timer view comes up (the tray and a preset can
   * ask while Settings is open) and a message says what to fill in.
   */
  checkRequiredBeforeStop: () => {
    const state = get();
    if (!state.timer.running) return true;
    const drafts = pendingEditsReader ? pendingEditsReader() : null;
    const workspace = state.workspaces.find(
      (w) => w.id === (state.timer.workspaceId ?? state.selectedWorkspaceId)
    );
    const reason = stopBlockedReason({
      descriptionRequired: !!workspace?.descriptionRequired,
      description: drafts?.description ?? state.description,
      extraFieldDefs: state.extraFieldDefs,
      extraValues: drafts?.extraValues ?? state.extraValues,
    });
    if (!reason) return true;
    set({ view: 'timer' });
    state.addToast({ type: 'error', message: t(reason) });
    return false;
  },

  /** "Stop timer" in the tray menu: exactly the Stop button. */
  stopTimerFromTray: () => get().stopTimer(),

  /**
   * Stops the timer on screen: the one path behind every way of stopping (the Stop button, the
   * End time field, the tray, Retry, "+", "Stop and start new"). Checks the required fields, saves
   * the timer view's unsaved edits, writes the end to Notion and shows the empty form. It does not
   * touch `runningTimers` or decide what happens next; callers do that. Resolves true once the
   * entry is stopped, false when it isn't (a message or dialog says why), a stop was already under
   * way or another Notion account signed in meanwhile.
   *
   * @param {Date|null} manualEnd - the end time picked; none means the one still in the End time
   *   field, or else the moment of the click.
   */
  _stopActivePage: async (manualEnd = null) => {
    const { timer, isStopping } = get();
    if (!timer.running) return true;
    if (isStopping) return false;
    const epoch = accountEpoch;
    const pickedEnd = manualEnd ?? pendingEditsReader?.()?.end ?? null;
    const clickedAt = new Date();
    if (!(await requiredFieldsKnown(set, get)) || epoch !== accountEpoch) return false;
    // Stopped or replaced while the fields were being read.
    if (get().timer.notionPageId !== timer.notionPageId) return !get().timer.running;
    // Checked before saving, so a refused stop writes nothing.
    if (!get().checkRequiredBeforeStop()) return false;
    // Until this is done no other timer can be put on screen (loadRunningTimer).
    set({ isStopping: true });
    try {
      if (!(await get().flushPendingEdits()) || epoch !== accountEpoch) return false;
      return await inEntryOrder(async () => {
        if (epoch !== accountEpoch) return false;
        const shown = get().timer;
        // Deleted here meanwhile: nothing left to stop.
        if (shown.notionPageId !== timer.notionPageId) return !shown.running;
        // Of an earlier try that failed; this one says how it goes.
        set((s) => ({ toasts: s.toasts.filter((toast) => toast.stopOf !== timer.notionPageId) }));
        const { stopped, elsewhere, endBeforeStart, error } = await writeStop(get, shown, pickedEnd, clickedAt, epoch);
        if (epoch !== accountEpoch) return false;
        if (stopped) {
          if (elsewhere) get().addToast({ type: 'info', message: t('timerStoppedElsewhere') });
          entryStopped(set, get, timer.notionPageId);
          return true;
        }
        if (endBeforeStart) {
          get().addToast({ type: 'error', message: t('toastEndBeforeStart') });
          return false;
        }
        const msg = errorMessage(error);
        if (isPageDeletedError(msg)) {
          get()._showDeletedPageDialog(shown);
          return false;
        }
        get().addToast({
          type: 'error',
          sticky: true,
          stopOf: timer.notionPageId,
          message: `${t('toastStopError')}: ${msg}`,
          action: {
            label: t('toastStopRetry'),
            // Another timer can be running by the time this is clicked; that one goes on.
            run: () => (get().timer.notionPageId === timer.notionPageId ? get().stopTimer(pickedEnd) : undefined),
          },
        });
        return false;
      });
    } finally {
      if (epoch === accountEpoch) set({ isStopping: false });
    }
  },

  /** Stops the timer on screen (see _stopActivePage), then shows another one that is still running. */
  stopTimer: async (manualEnd = null) => {
    const { timer, isStopping } = get();
    if (isStopping || !timer.running) return;
    const epoch = accountEpoch;
    if (!(await get()._stopActivePage(manualEnd)) || epoch !== accountEpoch) return;

    const remainingRunning = get().runningTimers.filter((x) => x.pageId !== timer.notionPageId);
    set({ runningTimers: remainingRunning });
    if (remainingRunning.length > 0) {
      get().loadRunningTimer(remainingRunning[0]);
    }
    get().loadRunningTimers();
    get().loadRecentEntries();
  },

  // ---- Running timers loaded from Notion ----

  loadRunningTimers: async () => {
    const { workspaces, notionAccount, runningTimersLoading } = get();
    if (accountReload || !notionAccount || !workspaces.length || runningTimersLoading) return;
    const epoch = accountEpoch;

    set({ runningTimersLoading: true });
    const allRunning = [];
    // Workspaces Notion answered for. Of the others (offline, waking from sleep, rate limited,
    // or a workspace removed on another device) the result is unknown, not empty: a failed
    // query used to read as "nothing running", which cleared the active timer as "stopped
    // elsewhere" on every network blip.
    const checkedWorkspaceIds = new Set();

    for (const ws of workspaces) {
      const pm = ws.propertyMap;
      if (!ws.timeEntriesDbId || !pm?.timeEntryStatusProp || !pm?.timeEntryStatusRunning) continue;
      try {
        const pages = await api.fetchRunningTimers(
          ws.timeEntriesDbId,
          pm.timeEntryStatusProp,
          pm.timeEntryStatusRunning,
          pm.timeEntryDateProp,
        );
        for (const page of pages) {
          allRunning.push({ ...page, workspaceId: ws.id, workspaceName: ws.name, propertyMap: pm });
        }
        checkedWorkspaceIds.add(ws.id);
      } catch {
        // Keep what was last known for this workspace (same as the Android app).
        allRunning.push(...get().runningTimers.filter((rt) => rt.workspaceId === ws.id));
      }
      // Another Notion account signed in meanwhile: these are not its timers.
      if (epoch !== accountEpoch) return;
    }

    allRunning.sort((a, b) => new Date(b.startISO) - new Date(a.startISO));

    // Drop entries that were just stopped locally (Notion replication lag), and
    // prune the guard map of anything older than its TTL.
    const now = Date.now();
    const recentlyStopped = {};
    for (const [pid, ts] of Object.entries(get().recentlyStopped)) {
      if (now - ts < RECENTLY_STOPPED_TTL_MS) recentlyStopped[pid] = ts;
    }
    const visibleRunning = allRunning.filter((rt) => !recentlyStopped[rt.pageId]);

    // Merge deltas into the existing list instead of replacing it wholesale, so
    // entries that are still running keep their identity/position (no flicker or
    // momentary disappearance while switching timers).
    set({ runningTimersLoading: false, runningTimers: mergeById(get().runningTimers, visibleRunning), recentlyStopped });

    // If the active timer is no longer running in Notion (stopped elsewhere), clear it
    const activeTimer = get().timer;
    if (activeTimer.running && activeTimer.notionPageId) {
      const stillRunning = visibleRunning.some((rt) => rt.pageId === activeTimer.notionPageId);
      if (!checkedWorkspaceIds.has(activeTimer.workspaceId) || wasJustStarted(activeTimer.notionPageId) || get().isStopping) {
        // Couldn't check, or Notion's query hasn't caught up with a timer
        // started here yet, keep it running until the next refresh. One being
        // stopped here is cleared by that stop.
      } else if (!stillRunning) {
        // What was typed for it still goes to that entry.
        pendingEditsSender?.();
        unsavedStarts.delete(activeTimer.notionPageId);
        showIdle(set, get);
        get().addToast({ type: 'info', message: t('timerStoppedElsewhere') });
      } else {
        get().refreshActiveTimerFieldsFromNotion(activeTimer.notionPageId, activeTimer.workspaceId, activeTimer.propertyMap);
      }
    } else if (!activeTimer.running && !get().isStarting && !get().preparingStart && visibleRunning.length > 0) {
      get().loadRunningTimer(visibleRunning[0]);
    }
  },

  _markStopped: (pageId) => {
    if (!pageId) return;
    set((s) => ({ recentlyStopped: { ...s.recentlyStopped, [pageId]: Date.now() } }));
  },

  loadRecentEntries: async () => {
    const { workspaces, notionAccount, recentEntriesLoading } = get();
    if (accountReload || !notionAccount || !workspaces.length || recentEntriesLoading) return;
    const epoch = accountEpoch;

    set({ recentEntriesLoading: true });
    const allRecent = [];
    let failed = false;
    for (const ws of workspaces) {
      const pm = ws.propertyMap;
      if (!ws.timeEntriesDbId || !pm?.timeEntryStatusProp || !pm?.timeEntryStatusDone) continue;
      try {
        const pages = await api.fetchRecentEntries(
          ws.timeEntriesDbId,
          pm.timeEntryStatusProp,
          pm.timeEntryStatusDone,
          pm.timeEntryDateProp,
        );
        for (const page of pages) {
          allRecent.push({ ...page, workspaceId: ws.id, workspaceName: ws.name, propertyMap: pm });
        }
      } catch {
        failed = true;
      }
      // Another Notion account signed in meanwhile: these are not its entries.
      if (epoch !== accountEpoch) return;
    }
    allRecent.sort((a, b) => (b.endISO || b.startISO || '').localeCompare(a.endISO || a.startISO || ''));
    const top = allRecent.slice(0, 15);
    // Merge deltas (keeping existing entries' identity), then re-apply the recent
    // ordering so newly completed entries surface without a full list reload.
    const merged = mergeById(get().recentEntries, top)
      .filter((r) => top.some((x) => x.pageId === r.pageId))
      .sort((a, b) => (b.endISO || b.startISO || '').localeCompare(a.endISO || a.startISO || ''));
    set({ recentEntriesLoading: false, recentEntries: merged, recentEntriesFailed: failed && merged.length === 0 });
  },

  confirmDelete: (entry, context) => set({ deleteConfirm: { pageId: entry.pageId, title: entry.title, context } }),
  cancelDelete: () => set({ deleteConfirm: null }),

  deleteEntry: async () => {
    const { deleteConfirm } = get();
    if (!deleteConfirm) return;
    const { pageId, context } = deleteConfirm;
    set({ deleteConfirm: null });
    try {
      await api.deletePage(pageId);
      get()._markStopped(pageId);
      const { timer } = get();
      unsavedStarts.delete(pageId);
      if (timer.running && timer.notionPageId === pageId) {
        showIdle(set, get);
        set((s) => ({ runningTimers: s.runningTimers.filter((r) => r.pageId !== pageId) }));
      } else if (context !== 'recent') {
        set((s) => ({ runningTimers: s.runningTimers.filter((r) => r.pageId !== pageId) }));
      } else {
        set((s) => ({ recentEntries: s.recentEntries.filter((r) => r.pageId !== pageId) }));
      }
      get().loadRunningTimers();
      get().loadRecentEntries();
    } catch (err) {
      get().addToast({ type: 'error', message: `${t('toastDeleteError')}: ${errorMessage(err)}` });
    }
  },

  openNotionPage: (url) => { api.openExternal(url); },

  loadRunningTimer: async (rt) => {
    const state = get();
    // The timer on screen is being stopped, or a new one is being started: that is finished first.
    if (state.isStopping || state.isStarting || state.preparingStart) return;
    // What was typed for the timer now on screen still goes to that entry.
    if (state.timer.running && state.timer.notionPageId !== rt.pageId) pendingEditsSender?.();
    // The form, its workspace and the clock change together, before anything is waited for: with a
    // wait in between, a second click showed one entry under the other one's workspace.
    let fields = null;
    if (state.selectedWorkspaceId !== rt.workspaceId) {
      fields = get().selectWorkspace(rt.workspaceId);
    } else if (state.timer.notionPageId !== rt.pageId) {
      // The other entry's values must not stand in for this one's when those can't be read.
      set({ selectedProjectId: null, extraValues: emptyExtraValues(state.extraFieldDefs) });
    }

    // A title this app generated for an empty description reads back as an
    // empty description, so the input is never pre-filled with a date.
    const description = isFallbackDescription(rt.title, parseNotionDate(rt.startISO), get().dateFormat)
      ? ''
      : rt.title;
    // A start picked for it earlier that Notion never got is still the right one.
    const unsaved = unsavedStarts.get(rt.pageId);
    const startISO = unsaved ?? rt.startISO;

    api.saveSettings({
      activeTimer: {
        notionPageId: rt.pageId,
        roundedStart: startISO,
        rawStart: startISO,
        workspaceId: rt.workspaceId,
        projectId: null,
        projectName: '',
        description,
        propertyMap: rt.propertyMap,
        ...(unsaved && { startUnsaved: true }),
      },
    });

    // Only update description; leave runningTimers untouched so the list stays stable.
    // The active/inactive styling is derived from timer.notionPageId, not the list order.
    set({
      description,
      ...(state.timer.notionPageId !== rt.pageId && { extrasUnreadFor: rt.pageId }),
    });

    get().beginTicking({
      pageId: rt.pageId,
      workspaceId: rt.workspaceId,
      roundedStart: parseNotionDate(startISO),
      startISO,
      rawStart: parseNotionDate(startISO),
      propertyMap: rt.propertyMap,
      startUnsaved: !!unsaved,
    });

    await fields;
    // Another timer (or another Notion account's) is on screen by now: that one reads its own.
    if (get().timer.notionPageId !== rt.pageId) return;
    // The running-timers list only carries title/start/url, so fetch the page's
    // full properties to restore its connected project and extra field values.
    await get().refreshActiveTimerFieldsFromNotion(rt.pageId, rt.workspaceId, rt.propertyMap);
  },

  /**
   * Re-reads the active timer's connected project and extra field values straight
   * from its Notion page, so Notion stays the source of truth instead of whatever
   * was last cached locally (e.g. if the page was edited directly in Notion, or
   * from another device, while this device had it loaded). Called when a running
   * timer is first loaded, and on every subsequent sync (manual refresh, 60s
   * auto-refresh) while it's still the active one.
   */
  refreshActiveTimerFieldsFromNotion: async (pageId, workspaceId, propertyMap) => {
    const workspace = get().workspaces.find((w) => w.id === workspaceId);
    if (!workspace) return;
    const epoch = accountEpoch;
    const startBefore = get().timer.startISO;
    const detailsBefore = detailsChanges;
    try {
      const props = await api.getPageProperties(pageId);
      if (epoch !== accountEpoch || get().timer.notionPageId !== pageId) return;

      // The start was changed on another device or in Notion. Not when it was changed here
      // meanwhile, or when Notion doesn't have the one from here yet.
      const { timer } = get();
      const notionStart = props?.[propertyMap?.timeEntryDateProp]?.date?.start;
      const start = startForStop(timer.rawStart, notionStart);
      if (!timer.startUnsaved && !get().isStopping && timer.startISO === startBefore && start !== timer.rawStart) {
        set((s) => ({ timer: { ...s.timer, rawStart: start, roundedStart: start, startISO: toNotionDateTime(start) } }));
        saveActiveTimer(get);
      }

      const relProp = propertyMap?.timeEntryRelationProp;
      const projectId = relProp ? parsePropertyValue('relation', props[relProp]) || null : null;
      let projectName = '';
      if (projectId && workspace.projectsDbId) {
        const pages = await api.fetchDatabasePages(workspace.projectsDbId).catch(() => []);
        projectName = pages.find((p) => p.id === projectId)?.name ?? '';
      }

      // Don't rely on the store's extraFieldDefs; it may still belong to a
      // different workspace or not have finished loading yet. Fetch the live
      // schema directly, same as loadExtraFields does, to get the real type
      // for each configured extra field.
      // When the schema can't be fetched the values are unknown, not empty: the
      // current ones stay. Emptying them made the next description save clear
      // the fields on the Notion page.
      const fetched = await readExtraValues(workspace, props);

      // Or another workspace's form is being loaded for the timer picked next.
      if (epoch !== accountEpoch || get().timer.notionPageId !== pageId || get().selectedWorkspaceId !== workspaceId) return;
      // An edit was saved while this was being read: these can be the values from before it. That
      // save is followed by a new read.
      if (detailsBefore !== detailsChanges) return;
      const extraValues = fetched ?? get().extraValues;
      set({ selectedProjectId: projectId, extraValues, ...(fetched && { extrasUnreadFor: null }) });
      saveActiveTimer(get, projectName);
    } catch {
      // Keep whatever values were already loaded on failure; the timer itself
      // is already usable.
    }
  },

  /** Stops a running timer that is not the one on screen. */
  stopOtherRunningTimer: async (rt) => {
    // Shown since the list was drawn: then it is stopped like any timer on screen.
    if (get().timer.notionPageId === rt.pageId) return get().stopTimer();
    const epoch = accountEpoch;
    const clickedAt = new Date();
    await inEntryOrder(async () => {
      if (epoch !== accountEpoch) return;
      const entry = { ...rt, notionPageId: rt.pageId, rawStart: parseNotionDate(rt.startISO) };
      const { stopped, elsewhere, error } = await writeStop(get, entry, null, clickedAt, epoch);
      if (epoch !== accountEpoch) return;
      if (!stopped) {
        get().addToast({ type: 'error', message: `${t('toastStopError')}: ${errorMessage(error)}` });
        return;
      }
      if (elsewhere) get().addToast({ type: 'info', message: t('timerStoppedElsewhere') });
      entryStopped(set, get, rt.pageId);
      set((s) => ({ runningTimers: s.runningTimers.filter((x) => x.pageId !== rt.pageId) }));
      get().loadRunningTimers();
      get().loadRecentEntries();
    });
  },

  // ---- Theme ----

  setTheme: async (theme) => {
    const saved = get()._saveSynced({ theme });
    get().applyTheme();
    await saved;
  },

  applyTheme: () => {
    const { theme } = get();
    // Keeps the Mica backdrop and native controls in the same mode as the UI.
    api.setNativeTheme?.(theme);
    // "auto" resolves to the system mode here, so the CSS only has to know
    // about the explicit light/dark classes.
    const mq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    if (mq && !followingSystemTheme) {
      followingSystemTheme = true;
      mq.addEventListener('change', () => get().applyTheme());
    }
    const dark = theme === 'dark' || (theme !== 'light' && (mq ? mq.matches : true));
    const root = document.documentElement;
    root.classList.add(dark ? 'dark' : 'light');
    root.classList.remove(dark ? 'light' : 'dark');
  },

  // ---- Refresh ----

  refreshAll: () => {
    const s = get();
    if (s.notionAccount && s.syncEnabled) {
      get().syncNow();
    }
    get()._retryExtraFields({ quiet: true });
    get().loadRunningTimers();
    get().loadRecentEntries();
  },

  // ---- Settings sync (sign-in server) ----

  /** Turns syncing on or off on this device. Turning it on syncs straight away. */
  setSyncEnabled: async (syncEnabled) => {
    await api.saveSettings({ syncEnabled });
    set({ syncEnabled, syncError: null });
    if (syncEnabled) get().syncNow();
  },

  /** Deletes the copy on the server and stops syncing on this device. */
  deleteSyncedSettings: async () => {
    if (deletingSynced) return;
    const epoch = accountEpoch;
    // No sync while deleting: a push still on its way would put the copy back on the server.
    deletingSynced = true;
    try {
      await syncUnderWay;
      if (epoch !== accountEpoch) return;
      await api.deleteSyncedSettings();
      if (epoch !== accountEpoch) return;
      set({ syncEnabled: false, lastSyncedUpdatedAt: null, syncedSettings: null, sentSettings: null, syncError: null });
      await api.saveSettings({ syncEnabled: false, lastSyncedUpdatedAt: undefined, syncedSettings: undefined, sentSettings: undefined });
      get().addToast({ type: 'success', message: t('toastSyncDeleted') });
    } catch (err) {
      get().addToast({ type: 'error', message: errorMessage(err) });
    } finally {
      deletingSynced = false;
    }
  },

  /** Brings this device and the server in step: lib/syncDecision.js, same rules as Android. */
  syncNow: () => {
    const { notionAccount, syncEnabled, syncing } = get();
    if (accountReload || deletingSynced || !notionAccount || !syncEnabled || syncing) return Promise.resolve();
    syncUnderWay = get()._sync();
    return syncUnderWay;
  },

  _sync: async () => {
    // The server's answer is the settings of the account that asked. If another Notion account
    // signs in while a sync is under way, what comes back must not be taken or sent on as its.
    const epoch = accountEpoch;
    const stale = () => epoch !== accountEpoch;
    set({ syncing: true, syncError: null });
    try {
      let remote = await api.getSyncedSettings();
      let sent = stale() ? null : takeUnansweredPush(set, get, remote);
      // Again when a merge leaves something to push, or another device was faster with a push.
      for (let round = 0; round < 4 && !stale(); round++) {
        const local = get();
        const decision = syncDecision(
          {
            settingsUpdatedAt: local.settingsUpdatedAt,
            lastSyncedUpdatedAt: local.lastSyncedUpdatedAt,
            hasSettings: local.workspaces.length > 0,
          },
          remote
        );
        if (decision === 'none') {
          // In step since a version that didn't keep the settings it was in step with: the next
          // merge needs them to tell who changed or deleted what.
          if (remote && !local.syncedSettings) {
            const patch = { syncedSettings: normalizePayload(remote) };
            set(patch);
            api.saveSettings(patch);
          }
          break;
        }
        if (decision === 'pull') {
          applySyncPayload(set, get, remote, remote);
          break;
        }
        if (decision === 'merge') {
          const mine = buildSyncPayload(local, local.settingsUpdatedAt || '');
          const theirs = normalizePayload(remote);
          const base = mergeBase(local, remote);
          const merged = mergeSettings(base, mine, theirs, base && sent);
          sent = null;
          // Nothing of this device's own left over: it is simply in step.
          merged.updatedAt = sameSettings(merged, theirs)
            ? remote.updatedAt
            : nextStamp(Date.now(), local.settingsUpdatedAt, remote.updatedAt);
          applySyncPayload(set, get, merged, remote);
          continue;
        }
        // Settings from before sync existed have no date yet, and one the server would refuse
        // (made while this PC's clock was wrong) or finds too old gets a new one.
        const known = local.settingsUpdatedAt;
        const usable = known && !isFarAhead(known) && !(remote && remote.updatedAt >= known);
        const updatedAt = usable ? known : nextStamp(Date.now(), remote?.updatedAt);
        const payload = buildSyncPayload(local, updatedAt);
        // Kept until the answer is in: when that gets lost, the next sync has to know what was sent.
        set({ sentSettings: payload });
        await api.saveSettings({ sentSettings: payload });
        if (stale()) return;
        const result = await api.putSyncedSettings(payload, remote?.updatedAt ?? null);
        if (stale()) return;
        if (result.accepted) {
          // Only "what the server has" moves. A setting changed while the push was under way
          // has a newer settingsUpdatedAt; writing the pushed one over it made that edit look
          // synced, and it was never sent.
          // The server dates it itself when this PC's clock is wrong.
          const storedAt = result.payload?.updatedAt ?? updatedAt;
          const patch = { lastSyncedUpdatedAt: storedAt, syncedSettings: { ...payload, updatedAt: storedAt }, sentSettings: null };
          if (get().settingsUpdatedAt === known) patch.settingsUpdatedAt = storedAt;
          else get()._syncSoon();
          set(patch);
          api.saveSettings(patch);
          break;
        }
        const refused = { sentSettings: null };
        set(refused);
        api.saveSettings(refused);
        if (!result.payload) break;
        remote = result.payload;
      }
      if (stale()) return;
      set({ syncing: false });
    } catch (err) {
      if (stale()) return;
      set({ syncing: false, syncError: errorMessage(err) });
    }
  },

  // ---- Edit running timer ----

  /**
   * Writes the running entry's description and the extra fields in `extraEdits` ({ name: value },
   * only the ones the user changed). Resolves true once Notion has them.
   *
   * Only what differs from the entry's known values is sent. The app reads some fields in a
   * simpler form than Notion keeps them (one person of several, text without its formatting, a
   * file by a temporary address), and its copy can be a minute old, so sending a field back
   * that the user didn't touch would damage it or undo a change made elsewhere.
   */
  updateTimerDetails: (description, extraEdits = {}) => {
    const asked = get();
    if (!asked.timer.running) return Promise.resolve(false);
    detailsChanges += 1;
    const run = detailsSave.then(async () => {
      try {
        return await writeTimerDetails(set, get, asked, description, extraEdits);
      } finally {
        detailsChanges += 1;
      }
    });
    detailsSave = run.catch(() => {});
    return run;
  },

  // ---- Deleted page handling ----

  _showDeletedPageDialog: (timer) => {
    set({
      deletedPageInfo: {
        notionPageId: timer.notionPageId,
        title: get().description || '',
        startISO: timer.startISO || timer.roundedStart || null,
      },
    });
  },

  dismissDeletedPage: () => {
    const { deletedPageInfo, timer } = get();
    if (!deletedPageInfo) return;
    set({ deletedPageInfo: null });
    unsavedStarts.delete(deletedPageInfo.notionPageId);
    // Another timer may be on screen by now; that one goes on.
    if (timer.running && timer.notionPageId === deletedPageInfo.notionPageId) showIdle(set, get);
    get().loadRunningTimers();
    get().loadRecentEntries();
  },
}));

// ---- Helpers ----

/** `items` with the one with this id moved `step` places, or null when it can't move that way. */
function moved(items, id, step) {
  const from = items.findIndex((item) => item.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= items.length) return null;
  const result = [...items];
  [result[from], result[to]] = [result[to], result[from]];
  return result;
}

/** Puts the empty form on screen, for a timer that is stopped, deleted or gone: nothing of it may end up in the next entry. */
function showIdle(set, get) {
  const { timer, extraFieldDefs } = get();
  clearInterval(timer.tickInterval);
  api.saveSettings({ activeTimer: null });
  api.setTimerRunning(false);
  set({
    timer: { ...idleTimer },
    description: '',
    selectedProjectId: null,
    extraValues: emptyExtraValues(extraFieldDefs),
    extrasUnreadFor: null,
  });
}

/** An empty form for these fields. */
const emptyExtraValues = (defs) => Object.fromEntries(defs.map((def) => [def.name, emptyValueFor(def.type)]));

/**
 * What a workspace becomes when its dialog is saved. `opened`: as it was when the dialog opened,
 * `edited`: as it is in the dialog, `stored`: as it is now, with what a sync brought in meanwhile.
 * Presets aren't edited in the dialog. The same rules as a merge of two devices (mergeSettings),
 * where the dialog is the newer side.
 */
function mergeEditedWorkspace(opened, edited, stored) {
  if (!opened) return { ...stored, ...edited, presets: stored.presets || [] };
  const [workspace] = mergeSettings(
    { workspaces: [opened] },
    { updatedAt: '1', workspaces: [{ ...edited, presets: opened.presets || [] }] },
    { updatedAt: '0', workspaces: [stored] },
  ).workspaces;
  return workspace;
}

/** An entry has its end: it no longer shows as running, on screen or in the list. */
function entryStopped(set, get, pageId) {
  unsavedStarts.delete(pageId);
  get()._markStopped(pageId);
  if (get().timer.notionPageId === pageId) showIdle(set, get);
}

/**
 * Writes the start picked for the entry of `timer`, unless another one was picked for it since or
 * it was stopped. Runs in the entry queue (inEntryOrder).
 */
async function writeStart(set, get, timer, startISO, epoch) {
  const pageId = timer.notionPageId;
  const isAsked = () => epoch === accountEpoch && unsavedStarts.get(pageId) === startISO;
  if (!isAsked()) return;
  try {
    // Whether it was stopped on another device or in Notion must be known: a start with an empty
    // end would take its end away. When it can't be read nothing is written; the start stays
    // "not saved yet" and goes out with the stop.
    const props = await api.getPageProperties(pageId);
    if (!isAsked()) return;
    if (alreadyStopped(props, timer.propertyMap)) {
      // What was typed for it still goes to that entry.
      if (get().timer.notionPageId === pageId) pendingEditsSender?.();
      entryStopped(set, get, pageId);
      get().addToast({ type: 'info', message: t('timerStoppedElsewhere') });
      get().loadRunningTimers();
      get().loadRecentEntries();
      return;
    }
    await api.updatePage(pageId, {
      [timer.propertyMap.timeEntryDateProp]: { date: { start: startISO, end: null } },
    });
  } catch (err) {
    if (epoch !== accountEpoch) return;
    const msg = errorMessage(err);
    if (isPageDeletedError(msg)) {
      if (get().timer.notionPageId === pageId) get()._showDeletedPageDialog(timer);
      return;
    }
    get().addToast({ type: 'error', message: `${t('toastUpdateError')}: ${msg}` });
    return;
  }
  if (!isAsked()) return;
  unsavedStarts.delete(pageId);
  if (get().timer.notionPageId === pageId) {
    set((s) => ({ timer: { ...s.timer, startUnsaved: false } }));
    saveActiveTimer(get);
  } else {
    // The list still has the old start until its next refresh.
    set((s) => ({ runningTimers: s.runningTimers.map((rt) => (rt.pageId === pageId ? { ...rt, startISO } : rt)) }));
  }
}

/**
 * Writes the end of `entry` ({ notionPageId, propertyMap, rawStart, workspaceId }): the end picked
 * (`pickedEnd`) or the moment of the click. Runs in the entry queue (inEntryOrder) and only talks to
 * Notion; what is on screen is the caller's.
 *
 * The entry is read first. The start may have been changed on another device or in Notion since
 * this device last saw it, so the stop must not put the old one back; one changed here that Notion
 * never got is the right one. And when it was already stopped there, the end it got stays. When it
 * can't be read none of that is known, so nothing is written and the stop has failed.
 */
async function writeStop(get, entry, pickedEnd, clickedAt, epoch) {
  const { notionPageId: pageId, propertyMap } = entry;
  // The entry's own workspace decides the rounding, not whichever one the picker happens to show.
  const workspace = get().workspaces.find((w) => w.id === entry.workspaceId);
  const rm = workspace?.roundingMinutes ?? get().getRoundingMinutes();
  try {
    const unsaved = unsavedStarts.get(pageId);
    let rawStart = unsaved ? parseNotionDate(unsaved) : new Date(entry.rawStart);
    const dateProp = propertyMap?.timeEntryDateProp;
    if (dateProp) {
      const props = await api.getPageProperties(pageId);
      if (epoch !== accountEpoch) return { stopped: false };
      if (alreadyStopped(props, propertyMap)) return { stopped: true, elsewhere: true };
      if (!unsaved) rawStart = startForStop(rawStart, props?.[dateProp]?.date?.start);
    }
    if (pickedEnd && pickedEnd < rawStart) return { stopped: false, endBeforeStart: true };
    const end = pickedEnd ?? clickedAt;
    const start = rm > 0 ? computeStartTime(rawStart, rm) : rawStart;
    await api.stopTimeEntry({
      pageId,
      startISO: toNotionDateTime(start),
      endISO: toNotionDateTime(rm > 0 ? computeEndTime(start, end, rm) : end),
      props: propertyMap,
    });
    return { stopped: true };
  } catch (error) {
    return { stopped: false, error };
  }
}

/** One write for updateTimerDetails; `asked` is the state when the user made the change. */
async function writeTimerDetails(set, get, asked, description, extraEdits) {
  const { timer } = asked;
  const epoch = accountEpoch;
  const isCurrent = () => epoch === accountEpoch && get().timer.notionPageId === timer.notionPageId;
  if (epoch !== accountEpoch) return false;
  set({ detailsRefused: false });
  // Switched to another timer while an earlier save was going out: the edit still belongs to the
  // entry it was made on, and is compared with that entry's values, not with the new timer's.
  // The same while the form is being loaded for another workspace's timer.
  const inForm = () => isCurrent() && get().selectedWorkspaceId === asked.selectedWorkspaceId;
  const known = inForm() ? get() : asked;
  const pm = timer.propertyMap;
  const properties = {};

  // The description may be cleared; the page itself never gets an empty title
  // (that shows up as "Untitled" in Notion), so it falls back to the entry's
  // start date, same as when the timer was started without a description.
  const newDescription = description.trim();
  if (pm?.timeEntryTitleProp && newDescription !== (known.description || '').trim()) {
    const startDate = new Date(known.timer.rawStart || known.timer.startISO || Date.now());
    const title = newDescription || fallbackDescription(startDate, known.dateFormat);
    properties[pm.timeEntryTitleProp] = { title: [{ text: { content: title } }] };
  }
  for (const def of asked.extraFieldDefs) {
    if (!(def.name in extraEdits)) continue;
    const [next, now] = [extraEdits[def.name], known.extraValues[def.name]].map((v) => coerceInputValue(def.type, v));
    if (JSON.stringify(next) === JSON.stringify(now)) continue;
    // An emptied field is cleared explicitly.
    const value = buildPropertyValue(def.type, next) ?? buildEmptyNotionValue(def.type);
    if (value) properties[def.name] = value;
  }

  let refused = [];
  if (Object.keys(properties).length > 0) {
    const outcome = await writeAccepted(timer.notionPageId, properties);
    refused = outcome.refused;
    if (outcome.error) {
      const msg = errorMessage(outcome.error);
      if (isPageDeletedError(msg)) {
        if (isCurrent()) get()._showDeletedPageDialog(timer);
        return false;
      }
      get().addToast({ type: 'error', message: `${t('toastUpdateError')}: ${msg}` });
      if (!refused.length) return false;
      set({ detailsRefused: true });
    }
  }

  // The timer may have been stopped or switched while the write was in
  // flight; don't put its values back into the (now idle/other) form.
  if (!inForm()) return !refused.length;

  // A refused field keeps the value the entry has.
  const savedEdits = Object.fromEntries(Object.entries(extraEdits).filter(([name]) => !refused.includes(name)));
  const savedDescription = refused.includes(pm?.timeEntryTitleProp) ? get().description : newDescription;
  const extraValues = { ...get().extraValues, ...savedEdits };
  set({ description: savedDescription, extraValues });
  const { timer: current } = get();
  saveActiveTimer(get);

  // Refresh to ensure consistency
  get().loadRunningTimers();
  get().loadRecentEntries();
  if (!refused.length) return true;
  // The database changed in Notion: a field that is gone must not stay required on screen.
  const workspace = get().workspaces.find((w) => w.id === current.workspaceId);
  if (workspace) await get().loadExtraFields(workspace);
  return false;
}

/**
 * Writes `properties`. Notion rejects the whole request when it refuses one of them (renamed or
 * removed there), so they are then written one by one and the rest is kept. `refused` is empty
 * when the write failed for another reason and may be tried again. Same as Android's TimerDetails.
 */
async function writeAccepted(pageId, properties) {
  const write = (props) => api.updatePage(pageId, props).then(() => null, (err) => err);
  let error = await write(properties);
  if (!error || !isRefusedEdit(errorMessage(error))) return { refused: [], error };
  const names = Object.keys(properties);
  if (names.length === 1) return { refused: names, error };
  const refused = [];
  for (const name of names) {
    const failure = await write({ [name]: properties[name] });
    if (!failure) continue;
    if (!isRefusedEdit(errorMessage(failure))) return { refused: [], error: failure };
    refused.push(name);
    error = failure;
  }
  return { refused, error: refused.length ? error : null };
}

/** Resolves once the selected workspace's extra-field definitions are loaded. */
async function waitForExtraFields(get) {
  if (get().extrasLoading && extrasLoadPromise) {
    await extrasLoadPromise.catch(() => {});
  }
}

/**
 * Waits for the form's extra fields and loads them again when that failed before. Resolves false,
 * after a message, when they still can't be loaded: nothing that depends on them may go on then.
 */
async function extraFieldsReady(get) {
  await waitForExtraFields(get);
  if (get().extrasFailed) await get()._retryExtraFields();
  await waitForExtraFields(get);
  return !get().extrasFailed;
}

/**
 * Whether the running entry's required fields can be checked. Fields that couldn't be loaded, or
 * values that couldn't be read, look like "nothing required" or "empty", so they are read again
 * first. False, after a message, when that fails: the entry keeps running. Same as Android.
 */
async function requiredFieldsKnown(set, get) {
  const { timer, workspaces } = get();
  const workspace = workspaces.find((w) => w.id === timer.workspaceId);
  if (!workspace?.extraProps?.some((prop) => prop.required)) return true;
  const isKnown = () => !get().extrasLoading && !get().extrasFailed && get().extrasUnreadFor !== timer.notionPageId;
  if (isKnown()) return true;
  const epoch = accountEpoch;
  set({ isStopping: true });
  try {
    if (!(await extraFieldsReady(get))) return false;
    if (epoch !== accountEpoch || get().extrasUnreadFor !== timer.notionPageId) return true;
    await get().refreshActiveTimerFieldsFromNotion(timer.notionPageId, timer.workspaceId, timer.propertyMap);
    if (epoch !== accountEpoch || get().extrasUnreadFor !== timer.notionPageId) return true;
    get().addToast({ type: 'error', message: t('errorLoadingExtras') });
    return false;
  } finally {
    if (epoch === accountEpoch) set({ isStopping: false });
  }
}

/**
 * The values of a workspace's extra fields as they are on a Notion page (`props`), read with
 * the live types from the database schema. Null when the schema could not be fetched, so the
 * caller keeps the values it has instead of taking "unknown" for "empty".
 */
async function readExtraValues(workspace, props) {
  const extraValues = {};
  if (!(workspace.extraProps?.length && workspace.timeEntriesDbId)) return extraValues;
  let schema;
  try {
    schema = await api.getDatabaseSchema(workspace.timeEntriesDbId);
  } catch {
    return null;
  }
  if (!schema) return null;
  for (const { propName: name } of workspace.extraProps) {
    const type = schema[name]?.type;
    if (!type || !WRITABLE_EXTRA_TYPES.includes(type)) continue;
    extraValues[name] = parsePropertyValue(type, props[name]);
  }
  return extraValues;
}

/** What is synced. Not the Notion sign-in, nor this PC's own options (always on top, start with Windows). */
const SYNCED_FIELDS = ['workspaces', 'theme', 'locale', 'dateFormat', 'timeFormat', 'showNotionLink', 'showArchiveAction'];

/** The settings as the server keeps them. */
function buildSyncPayload(state, updatedAt) {
  return { updatedAt, ...Object.fromEntries(SYNCED_FIELDS.map((key) => [key, state[key]])) };
}

/** The synced settings besides the workspaces. */
const PREFERENCE_FIELDS = SYNCED_FIELDS.filter((key) => key !== 'workspaces');

/**
 * The answer to an earlier push never came (the connection dropped, the app was ended). When the
 * server has exactly what was sent, this device was in step with it: what was changed here since
 * is a change to that. Compared with the copy from before it, something deleted here since the
 * push looked like something new from another device, and came back. Returns what was sent when
 * the server has something else: another device can have changed that since (mergeSettings).
 */
function takeUnansweredPush(set, get, remote) {
  const sent = get().sentSettings;
  if (!sent) return null;
  const patch = { sentSettings: null };
  if (remote && sameSettings(normalizePayload(remote), normalizePayload(sent))) {
    patch.lastSyncedUpdatedAt = remote.updatedAt;
    patch.syncedSettings = normalizePayload(remote);
    // Nothing changed since. The server can have given it another date.
    const { settingsUpdatedAt } = get();
    if (settingsUpdatedAt === sent.updatedAt) patch.settingsUpdatedAt = remote.updatedAt;
    // Changed since, but the server's date isn't older: with that date the change would never be sent.
    else if (settingsUpdatedAt && settingsUpdatedAt <= remote.updatedAt) patch.settingsUpdatedAt = nextStamp(Date.now(), remote.updatedAt);
  }
  set(patch);
  api.saveSettings(patch);
  return patch.syncedSettings ? null : normalizePayload(sent);
}

/** A payload with its workspaces in the current shape. */
const normalizePayload = (payload) => ({ ...payload, workspaces: normalizeWorkspaces(payload.workspaces) });

/**
 * Takes `payload` (the server's settings, or those merged with this device's) as this device's
 * settings, and remembers `remote` as what the server has. The store is changed at once and the
 * file after it, so a setting the user changes meanwhile is never overwritten.
 */
function applySyncPayload(set, get, payload, remote) {
  const before = get();
  const { updatedAt, ...settings } = normalizePayload(payload);
  const patch = {
    settingsUpdatedAt: updatedAt,
    lastSyncedUpdatedAt: remote.updatedAt,
    syncedSettings: normalizePayload(remote),
  };
  for (const key of SYNCED_FIELDS) {
    if (settings[key] !== undefined) patch[key] = settings[key];
  }
  if (patch.locale !== undefined) setLocale(patch.locale);
  set(patch);
  // A pulled payload can carry different workspaces, presets and language,
  // all three are baked into the tray menu, so it is rebuilt once the main
  // process has the new values on disk.
  Promise.resolve(api.saveSettings(patch)).then(() => api.notifySettingsChanged?.());
  get().applyTheme();

  // The timer form shows the selected workspace: follow what happened to it.
  const find = (list) => list.find((w) => w.id === before.selectedWorkspaceId);
  const [was, is] = [find(before.workspaces), find(patch.workspaces)];
  if (was && !is && !before.timer.running) {
    set({ selectedWorkspaceId: null, selectedProjectId: null, extraFieldDefs: [], extraValues: {}, extrasMissing: 0 });
  } else if (was && is && JSON.stringify([was.timeEntriesDbId, was.extraProps]) !== JSON.stringify([is.timeEntriesDbId, is.extraProps])) {
    if (!is.extraProps.length) set({ extraFieldDefs: [], extrasMissing: 0, extrasFailed: false, extrasIncomplete: false });
    get().loadExtraFields(is);
  }
  // The first workspaces on this device: there is something to load now.
  if (!before.workspaces.length && patch.workspaces.length) {
    get().loadRunningTimers();
    get().loadRecentEntries();
  }
}

/**
 * Merges `incoming` into `current` keyed by pageId: existing entries keep their
 * position and are updated in place, entries no longer present are dropped, and
 * genuinely new entries are appended. This avoids clearing and fully reloading
 * the list on every refresh.
 */
function mergeById(current, incoming) {
  const incomingById = new Map(incoming.map((x) => [x.pageId, x]));
  const merged = current
    .filter((x) => incomingById.has(x.pageId))
    .map((x) => ({ ...x, ...incomingById.get(x.pageId) }));
  const existingIds = new Set(merged.map((x) => x.pageId));
  for (const item of incoming) {
    if (!existingIds.has(item.pageId)) merged.push(item);
  }
  return merged;
}

function buildEmptyNotionValue(type) {
  switch (type) {
    case 'rich_text': return { rich_text: [] };
    case 'select': return { select: null };
    case 'multi_select': return { multi_select: [] };
    case 'url': return { url: null };
    case 'email': return { email: null };
    case 'phone_number': return { phone_number: null };
    case 'number': return { number: null };
    case 'date': return { date: null };
    case 'relation': return { relation: [] };
    case 'people': return { people: [] };
    case 'files': return { files: [] };
    default: return null;
  }
}
