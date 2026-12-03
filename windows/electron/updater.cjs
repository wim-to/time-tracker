// Automatic updates for the installed app (electron-updater, GitHub Releases of wimvdon/time-tracker).
// The app checks at start and every few hours, downloads a new version in the background and
// tells the page when it is ready; it is installed on "Restart" or when Time Tracker quits.
// Plain module without Electron imports, so it runs under node --test.

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 30 * 1000;

/** Only the real, installed Windows app updates itself: not the Dev build and not `npm run dev`. */
function updatesEnabled({ isPackaged, name, platform }) {
  return isPackaged === true && platform === 'win32' && typeof name === 'string' && !name.endsWith('-dev');
}

/** Keeps only a plain version string such as "1.2.3" for the page. */
function cleanVersion(info) {
  const v = info && typeof info.version === 'string' ? info.version : '';
  return /^\d+\.\d+\.\d+([-+][0-9A-Za-z.+-]*)?$/.test(v) && v.length <= 40 ? v : null;
}

/**
 * Wires electron-updater's autoUpdater. `send(version)` tells the page an update is ready.
 * Errors (offline, GitHub unreachable) are only logged: the next check tries again.
 */
function createUpdater({ autoUpdater, send, log = () => {}, timers = { setTimeout, setInterval } }) {
  let ready = null;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => {
    const version = cleanVersion(info);
    if (!version) return;
    ready = version;
    send(version);
  });
  autoUpdater.on('error', (error) => log(`Update check failed: ${(error && error.message) || error}`));

  const check = () => {
    try {
      const result = autoUpdater.checkForUpdates();
      if (result && typeof result.catch === 'function') result.catch((error) => log(`Update check failed: ${(error && error.message) || error}`));
    } catch (error) {
      log(`Update check failed: ${(error && error.message) || error}`);
    }
  };

  return {
    start() {
      timers.setTimeout(check, FIRST_CHECK_MS);
      timers.setInterval(check, CHECK_EVERY_MS);
    },
    check,
    /** The version that is downloaded and waiting, or null. */
    ready: () => ready,
    /** Quits and installs the waiting update; does nothing when none is ready. */
    install() {
      if (!ready) return false;
      // Silent install, then start Time Tracker again.
      autoUpdater.quitAndInstall(true, true);
      return true;
    },
  };
}

module.exports = { CHECK_EVERY_MS, FIRST_CHECK_MS, updatesEnabled, cleanVersion, createUpdater };
