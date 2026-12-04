// Text for the tray menu. Electron-free, so it's unit tested (trayMenu.test.cjs).

/**
 * The menu line that starts a preset. Windows reads "&" in a menu label as "underline the next
 * letter" and drops it, so "R&D" showed as "RD"; "&&" shows one "&".
 */
function presetMenuLabel(name) {
  return `▶ ${String(name ?? '')}`.replace(/&/g, '&&');
}

module.exports = { presetMenuLabel };
