const { contextBridge, ipcRenderer } = require('electron');

// A preset can be sent (desktop shortcut with --preset=…) before the renderer
// has loaded its settings and subscribed; queue it instead of dropping it.
const pendingPresets = [];
let presetCallback = null;
ipcRenderer.on('tray:apply-preset', (_event, data) => {
  if (presetCallback) presetCallback(data);
  else pendingPresets.push(data);
});

// Which Notion account the settings the page has are from (accountData.cjs). It goes back with
// every change, so one made just before another account signed in isn't taken as that account's.
let settingsVersion = null;
async function getSettings() {
  const { settings, version } = await ipcRenderer.invoke('store:get');
  settingsVersion = version;
  return settings;
}

contextBridge.exposeInMainWorld('notionAPI', {
  getSettings: getSettings,
  getNotionAccount: () => ipcRenderer.invoke('auth:get'),
  signIn: () => ipcRenderer.invoke('auth:signIn'),
  cancelSignIn: () => ipcRenderer.invoke('auth:cancelSignIn'),
  signOut: () => ipcRenderer.invoke('auth:signOut'),
  onAuthChanged: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('auth:changed', listener);
    return () => ipcRenderer.removeListener('auth:changed', listener);
  },
  saveSettings: (data) => ipcRenderer.invoke('store:set', data, settingsVersion),
  searchDatabases: () => ipcRenderer.invoke('notion:searchDatabases'),
  getDatabaseSchema: (dbId) => ipcRenderer.invoke('notion:getDatabaseSchema', dbId),
  fetchDatabasePages: (dbId) => ipcRenderer.invoke('notion:fetchDatabasePages', dbId),
  listUsers: () => ipcRenderer.invoke('notion:listUsers'),
  createTimeEntry: (params) => ipcRenderer.invoke('notion:create', params),
  stopTimeEntry: (params) => ipcRenderer.invoke('notion:stop', params),
  fetchRunningTimers: (dbId, statusProp, statusRunning, dateProp) =>
    ipcRenderer.invoke('notion:fetchRunningTimers', dbId, statusProp, statusRunning, dateProp),
  fetchRecentEntries: (dbId, statusProp, statusDone, dateProp) =>
    ipcRenderer.invoke('notion:fetchRecentEntries', dbId, statusProp, statusDone, dateProp),
  deletePage: (pageId) => ipcRenderer.invoke('notion:deletePage', pageId),
  updatePage: (pageId, properties) => ipcRenderer.invoke('notion:updatePage', pageId, properties),
  getPageProperties: (pageId) => ipcRenderer.invoke('notion:getPageProperties', pageId),
  getSyncedSettings: () => ipcRenderer.invoke('sync:get'),
  putSyncedSettings: (payload, base) => ipcRenderer.invoke('sync:put', payload, base, settingsVersion),
  deleteSyncedSettings: () => ipcRenderer.invoke('sync:delete', settingsVersion),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  setAlwaysOnTop: (val) => ipcRenderer.invoke('window:alwaysOnTop', val),
  setStartWithWindows: (val) => ipcRenderer.invoke('window:startWithWindows', val),
  setNativeTheme: (theme) => ipcRenderer.send('window:setTheme', theme),
  onAccentColorChanged: (callback) => {
    const listener = (_event, color) => callback(color);
    ipcRenderer.on('appearance:accent', listener);
    return () => ipcRenderer.removeListener('appearance:accent', listener);
  },
  setTimerRunning: (running, color) => ipcRenderer.send('timer:state', { running, color: color || null }),
  notifySettingsChanged: () => ipcRenderer.send('settings:changed'),
  updateReady: () => ipcRenderer.invoke('update:ready'),
  onUpdateReady: (callback) => {
    const listener = (_event, version) => callback(version);
    ipcRenderer.on('update:ready', listener);
    return () => ipcRenderer.removeListener('update:ready', listener);
  },
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onTrayStopTimer: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('tray:stop-timer', listener);
    return () => ipcRenderer.removeListener('tray:stop-timer', listener);
  },
  onTrayApplyPreset: (callback) => {
    presetCallback = callback;
    // Deliver anything that arrived before the renderer finished loading.
    for (const data of pendingPresets.splice(0)) callback(data);
    return () => {
      if (presetCallback === callback) presetCallback = null;
    };
  },
});
