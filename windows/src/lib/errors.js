import { t } from './i18n.js';

// Codes the main process uses instead of text (electron/notionAuth.cjs, electron/notionClient.cjs).
const NOT_SIGNED_IN = 'NOT_SIGNED_IN';
const SIGN_IN_CANCELLED = 'SIGN_IN_CANCELLED';

/**
 * Returns a clean, user-displayable message from an error. Errors crossing
 * the IPC bridge arrive wrapped as "Error invoking remote method 'x': Error:
 * actual message"; strip that noise so toasts show only the actual message.
 */
export function errorMessage(err) {
  const message = String(err?.message || err).replace(
    /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
    ''
  );
  if (message === NOT_SIGNED_IN) return t('errorNotSignedIn');
  return isConnectionError(message) ? t('errorNoConnection') : message;
}

/**
 * True for the messages the main process gives when Notion or the sign-in server can't be reached
 * or doesn't answer (electron/notionClient.cjs, notionAuth.cjs, settingsSync.cjs). Same rule as
 * Android's NotionErrors.kt.
 */
export function isConnectionError(message) {
  return /(^|\()Network error|^Notion did not answer in time/.test(message || '');
}

/** True when the user stopped "Sign in with Notion" themselves; nothing to report then. */
export function isSignInCancelled(err) {
  return errorMessage(err) === SIGN_IN_CANCELLED;
}

/**
 * True when Notion will never take the value: the property was renamed, removed or changed type.
 * Trying again can't help then. Same rule as Android's NotionErrors.kt.
 */
export function isRefusedEdit(message) {
  return /is not a property that exists|is expected to be|failed validation/i.test(message || '');
}

/**
 * True when Notion says the entry's page is gone (deleted, in the trash, or no longer shared).
 * Looks for Notion's own wording, not for "404" anywhere: page ids and titles can contain that.
 */
export function isPageDeletedError(message) {
  return /could not find page|page not found|object_not_found|\(HTTP 404\)|can't edit .*(archived|trash)/i.test(message || '');
}
