// Checks on what the UI sends to the main process. Every IPC handler in main.cjs already
// refuses messages from any page but the app's own (isTrustedSender); these make sure the
// values themselves are what the handler expects before they reach Notion, the settings file
// or Windows. Electron-free, so it's unit tested (ipcValidation.test.cjs).

/** A Notion page, database or user id: 32 hex characters, with or without dashes. */
function isNotionId(value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value.replace(/-/g, ''));
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const isText = (value) => typeof value === 'string' && value.length > 0;
const isOptionalText = (value) => value == null || typeof value === 'string';

function fail(what) {
  throw new Error(`Invalid request: ${what}`);
}

/** Returns `value` when it is a Notion id, throws otherwise. `what` names it in the error. */
function notionId(value, what = 'Notion id') {
  if (!isNotionId(value)) fail(what);
  return value;
}

function text(value, what) {
  if (!isText(value)) fail(what);
  return value;
}

function optionalText(value, what) {
  if (!isOptionalText(value)) fail(what);
  return value || undefined;
}

function boolean(value, what) {
  if (typeof value !== 'boolean') fail(what);
  return value;
}

function plainObject(value, what) {
  if (!isPlainObject(value)) fail(what);
  return value;
}

/** The property names a call writes to: `required` must be set, `optional` may be left out. */
function propertyMap(props, required, optional = []) {
  plainObject(props, 'property names');
  for (const name of required) text(props[name], name);
  for (const name of optional) optionalText(props[name], name);
  return props;
}

/** notion:create, { dbId, title, startISO, projectId, props, extra }. */
function createTimeEntryParams(params) {
  plainObject(params, 'time entry');
  notionId(params.dbId, 'database id');
  text(params.title, 'title');
  text(params.startISO, 'start time');
  if (params.projectId) notionId(params.projectId, 'project id');
  propertyMap(
    params.props,
    ['timeEntryTitleProp', 'timeEntryDateProp', 'timeEntryStatusProp', 'timeEntryStatusRunning'],
    ['timeEntryRelationProp']
  );
  if (params.extra != null) plainObject(params.extra, 'extra fields');
  return params;
}

/** notion:stop, { pageId, startISO, endISO, props }. */
function stopTimeEntryParams(params) {
  plainObject(params, 'time entry');
  notionId(params.pageId, 'page id');
  text(params.startISO, 'start time');
  text(params.endISO, 'end time');
  propertyMap(params.props, ['timeEntryDateProp', 'timeEntryStatusProp', 'timeEntryStatusDone']);
  return params;
}

/** notion:fetchRunningTimers and notion:fetchRecentEntries, (dbId, statusProp, statusValue, dateProp). */
function statusQueryArgs(dbId, statusProp, statusValue, dateProp) {
  return [
    notionId(dbId, 'database id'),
    text(statusProp, 'status property'),
    text(statusValue, 'status'),
    optionalText(dateProp, 'date property'),
  ];
}

/**
 * True when the UI may write settings field `key`. The settings store reads a dot as "a field
 * inside a field" ("notionAuth.accessToken"), so the first part of the key is what counts:
 * comparing the whole key let such a key through to a protected field.
 */
function isWritableSettingsKey(key, protectedFields) {
  if (typeof key !== 'string' || !key) return false;
  return !protectedFields.includes(key.split('.')[0]);
}

const THEMES = ['auto', 'light', 'dark'];
const isTheme = (value) => typeof value === 'string' && THEMES.includes(value);

/**
 * timer:state: { running, color } (or, from older UI code, just true/false). Anything else,
 * null included, reads as "no timer running".
 */
function timerState(data) {
  if (isPlainObject(data)) {
    const color = typeof data.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : null;
    return { running: data.running === true, color };
  }
  return { running: data === true, color: null };
}

module.exports = {
  isNotionId,
  isPlainObject,
  isTheme,
  isWritableSettingsKey,
  notionId,
  boolean,
  plainObject,
  createTimeEntryParams,
  stopTimeEntryParams,
  statusQueryArgs,
  timerState,
};
