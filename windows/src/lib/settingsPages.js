/**
 * Settings is a hub of cards; five of them open a sub-page. This module holds the rules that
 * need no screen: which pages exist, where Back leads, when Escape may act as Back, and the
 * one-line summary each hub card shows under its title.
 */

/** The sub-pages, in the order of their cards on the hub. */
export const SETTINGS_PAGES = ['notion', 'workspaces', 'entryActions', 'appearance', 'sync'];

/** The page to show for `page`: itself when it is a known sub-page, otherwise null (the hub). */
export function settingsPage(page) {
  return SETTINGS_PAGES.includes(page) ? page : null;
}

/**
 * Where Back leads from `page` (a sub-page, or null for the hub): a sub-page returns to the
 * hub, the hub returns to the timer.
 */
export function settingsBack(page) {
  return settingsPage(page) ? { view: 'settings', page: null } : { view: 'timer', page: null };
}

/**
 * Whether a key press may act as Back. Only a bare Escape, and never while a dialog or a
 * drop-down list is open (Escape closes that first) or while the focus is in a field or a
 * list (there Escape belongs to the field, for instance to close the list of a select).
 */
export function escapeGoesBack({ key, targetTag = '', overlayOpen = false, modified = false }) {
  if (key !== 'Escape' || modified || overlayOpen) return false;
  return !['input', 'select', 'textarea'].includes(String(targetTag).toLowerCase());
}

/** The languages of the app, by the tag that is stored, each under its own name. */
export const LANGUAGES = [
  { value: 'en-GB', name: 'English' },
  { value: 'nl-BE', name: 'Nederlands' },
  { value: 'fr', name: 'Français' },
  { value: 'de', name: 'Deutsch' },
  { value: 'es', name: 'Español' },
  { value: 'it', name: 'Italiano' },
];

/** The name of a language as its own speakers write it; the tag itself when it is unknown. */
export function languageName(tag) {
  return LANGUAGES.find((l) => l.value === tag)?.name ?? String(tag || '');
}

const sentenceCase = (text) => (text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text);

/**
 * The summary line of every hub card, from the current settings.
 * @param {object} s the settings: notionAccount, workspaces, showNotionLink, showArchiveAction,
 *   theme, locale, resolvedLocale (the language in use when locale is 'system'), dateFormat,
 *   timeFormat, syncEnabled
 * @param {(key: string) => string} t the translation function
 */
export function hubSummaries(s, t) {
  const signedIn = !!s.notionAccount;
  const names = (s.workspaces || []).map((w) => w.name).filter(Boolean);
  const actions = [s.showNotionLink && t('summaryNotionLink'), s.showArchiveAction && t('summaryArchive')].filter(Boolean);
  const language = languageName(s.locale && s.locale !== 'system' ? s.locale : s.resolvedLocale);
  const theme = t(`theme_${['light', 'dark'].includes(s.theme) ? s.theme : 'auto'}`);
  return {
    notion: signedIn
      ? t('signedInTo').replace('{workspace}', s.notionAccount.workspaceName || 'Notion')
      : t('summaryNotSignedIn'),
    workspaces: names.length ? names.join(', ') : t('noWorkspacesYet'),
    entryActions: actions.length ? sentenceCase(actions.join(', ')) : t('switchOff'),
    appearance: [theme, language, s.dateFormat, t(s.timeFormat === '12h' ? 'opt12h' : 'opt24h')].filter(Boolean).join(', '),
    sync: !signedIn ? t('summaryNotSignedIn') : t(s.syncEnabled ? 'summarySyncOn' : 'summarySyncOff'),
  };
}
