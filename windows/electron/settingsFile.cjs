// Opens the settings file. electron-store throws when the file can't be read as settings (cut
// short by a power failure, or damaged by another program), and it did so before the window
// existed: the app then didn't start at all, until the file was deleted by hand. The damaged
// file is kept next to the new one, so nothing is thrown away.
// Electron-free, so it's unit tested (settingsFile.test.cjs).

const BACKUP_SUFFIX = '.damaged';

/**
 * Returns `open()`, the settings store. When the settings in `file` are damaged, moves the file
 * aside and opens a new one. Other errors (no access, disk full) are passed on.
 */
function openSettings({ open, file, fs, log = () => {} }) {
  try {
    return open();
  } catch (err) {
    if (err?.name !== 'SyntaxError') throw err;
    log(`The settings file is damaged; starting with new settings. The old file is ${file}${BACKUP_SUFFIX}`);
    fs.renameSync(file, file + BACKUP_SUFFIX);
    return open();
  }
}

module.exports = { BACKUP_SUFFIX, openSettings };
