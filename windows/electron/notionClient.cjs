// All Notion REST API calls. Runs in the main process only; the renderer
// never sees a Notion token.
//
// Every call takes `auth`: { token(), refresh(failedToken) } from notionAuth.cjs (a plain token
// string also works, for tests). When Notion answers 401 the token is renewed once and the call
// is retried; when it can't be renewed, the call fails with NOT_SIGNED_IN.

const { NOTION_API_URL } = require('./devSettings.cjs');
const { accountKeyFrom } = require('./accountData.cjs');

// Always Notion itself, unless main.cjs points a development run at a local mock server
// (setBaseUrl with devSettings.notionBaseUrl). This file never reads the environment.
let baseUrl = NOTION_API_URL;
/** Sets where the calls go. Called once at start-up; an installed app always gets Notion's own address. */
function setBaseUrl(url) {
  baseUrl = url || NOTION_API_URL;
}
const NOTION_VERSION = '2022-06-28';

/**
 * Notion allows roughly three requests per second per integration and answers
 * 429 once that is exceeded. Loading a workspace's fields fires several calls
 * at once (schema, related-database pages, users) on top of the running-timer
 * and recent-entry queries for every workspace, so a burst can easily hit that
 * ceiling. Retrying here (honouring Retry-After) keeps a throttled call from
 * surfacing as an empty schema or an empty option list further up.
 */
const MAX_ATTEMPTS = 4;

/** How long one request may take. Without a limit a stalled connection left the app waiting forever. */
const REQUEST_TIMEOUT_MS = 30_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const NOT_SIGNED_IN = 'NOT_SIGNED_IN';
const TIMEOUT_MESSAGE = 'Notion did not answer in time. Check your internet connection and try again.';

const tokenOf = (auth) => (typeof auth === 'string' ? auth : auth?.token?.() || '');

/** `repeatable: false`: not sent again after a server error, because Notion may have carried it out. */
async function notionFetch(auth, method, endpoint, body, { timeoutMs = REQUEST_TIMEOUT_MS, repeatable = true } = {}) {
  let token = tokenOf(auth);
  if (!token) throw new Error(NOT_SIGNED_IN);
  let renewed = false;
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') throw new Error(TIMEOUT_MESSAGE, { cause: err });
      throw new Error(`Network error reaching Notion: ${err.message}`, { cause: err });
    }
    // The limit also covers reading the answer.
    const data = await response.json().catch((err) => {
      if (err?.name === 'TimeoutError') throw new Error(TIMEOUT_MESSAGE, { cause: err });
      return {};
    });
    if (response.ok) return data;

    if (response.status === 401 && !renewed && typeof auth?.refresh === 'function') {
      renewed = true;
      token = await auth.refresh(token);
      if (!token) throw new Error(NOT_SIGNED_IN);
      continue;
    }

    const message = data.message || `Notion API error (HTTP ${response.status})`;
    const retryable = response.status === 429 || (repeatable && response.status >= 500);
    if (!retryable || attempt >= MAX_ATTEMPTS - 1) throw new Error(message);

    const retryAfterMs = Number(response.headers.get('Retry-After')) * 1000;
    const backoffMs = Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : 500 * 2 ** attempt;
    await sleep(Math.min(10_000, Math.max(300, backoffMs)));
  }
}

/** The longest text Notion takes in one piece of a title or text property. */
const MAX_TEXT_LENGTH = 2000;

/** Property values with texts longer than that split over several pieces, never inside an emoji. */
function splitLongTexts(properties) {
  const splitPiece = (piece) => {
    const content = piece?.text?.content;
    if (typeof content !== 'string' || content.length <= MAX_TEXT_LENGTH) return [piece];
    const pieces = [];
    for (let from = 0; from < content.length; ) {
      let to = Math.min(from + MAX_TEXT_LENGTH, content.length);
      if (to < content.length && /[\uD800-\uDBFF]/.test(content[to - 1])) to -= 1;
      pieces.push({ ...piece, text: { ...piece.text, content: content.slice(from, to) } });
      from = to;
    }
    return pieces;
  };
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => {
      const kind = ['title', 'rich_text'].find((k) => Array.isArray(value?.[k]));
      return [name, kind ? { ...value, [kind]: value[kind].flatMap(splitPiece) } : value];
    })
  );
}

/**
 * Which Notion account a sign-in belongs to: "<workspace id>:<user id>" (accountData.cjs).
 * `fallbackWorkspaceId` is the workspace id the sign-in came with. Throws when Notion can't be
 * reached or doesn't say.
 */
async function accountKey(auth, fallbackWorkspaceId = null) {
  const key = accountKeyFrom(await notionFetch(auth, 'GET', '/users/me'), fallbackWorkspaceId);
  if (!key) throw new Error('Notion did not say which account this sign-in belongs to.');
  return key;
}

/**
 * Returns all Notion databases the integration can access.
 * @returns [{ id, name }]
 */
async function searchDatabases(auth) {
  const results = [];
  let cursor;
  do {
    const data = await notionFetch(auth, 'POST', '/search', {
      filter: { value: 'database', property: 'object' },
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const db of data.results) {
      const name = (db.title || []).map((t) => t.plain_text).join('').trim() || '(Untitled)';
      results.push({ id: db.id, name });
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

/**
 * Returns the raw `properties` map of a database. Filtering by property type
 * happens in the renderer (src/lib/schema.js).
 * Shape: { [propName]: { id, type, status?: { options: [{ name, color, id }] }, ... } }
 */
async function getDatabaseSchema(auth, dbId) {
  const data = await notionFetch(auth, 'GET', `/databases/${dbId}`);
  return data.properties;
}

/**
 * Fetches all pages of a database as picker options, using whichever property
 * is the title (every Notion database has exactly one). Used for the project
 * picker and for relation-type extra fields. Sorted by most recently edited.
 * @returns [{ id, name }]
 */
async function fetchDatabasePages(auth, dbId) {
  const results = [];
  let cursor;
  do {
    const data = await notionFetch(auth, 'POST', `/databases/${dbId}/query`, {
      page_size: 100,
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const page of data.results) {
      const titleProp = Object.values(page.properties || {}).find((p) => p.type === 'title');
      // Entries without a title still have to be listed: a relation value
      // pointing at one would otherwise have no matching option and the field
      // would read as empty even though the page is linked.
      const name =
        (titleProp?.title || []).map((t) => t.plain_text).join('').trim() || '(Untitled)';
      results.push({ id: page.id, name });
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

/**
 * Returns the workspace members (for people-type extra fields).
 * @returns [{ id, name }]
 */
async function listUsers(auth) {
  const results = [];
  let cursor;
  do {
    const data = await notionFetch(
      auth,
      'GET',
      `/users?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`
    );
    for (const user of data.results) {
      if (user.type === 'person') {
        results.push({ id: user.id, name: user.name || user.person?.email || user.id });
      }
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  results.sort((a, b) => a.name.localeCompare(b.name));
  return results;
}

/**
 * Creates a new time entry page (START).
 * @param {object} params { dbId, title, startISO, projectId, props, extra }
 *   extra: pre-built Notion property values for the workspace's extra fields
 *   ({ [propName]: value }); managed properties win on a name collision.
 * @returns {{ pageId: string }}
 */
async function createTimeEntry(auth, { dbId, title, startISO, projectId, props, extra }) {
  const data = await notionFetch(auth, 'POST', '/pages', {
    parent: { database_id: dbId },
    properties: splitLongTexts({
      ...(extra || {}),
      [props.timeEntryTitleProp]: {
        title: [{ text: { content: title } }],
      },
      [props.timeEntryDateProp]: {
        date: { start: startISO, end: null },
      },
      [props.timeEntryStatusProp]: {
        status: { name: props.timeEntryStatusRunning },
      },
      ...(projectId && props.timeEntryRelationProp
        ? { [props.timeEntryRelationProp]: { relation: [{ id: projectId }] } }
        : {}),
    }),
  }, { repeatable: false });
  return { pageId: data.id };
}

/**
 * Completes a time entry (STOP). startISO must be the exact value used at
 * creation; it is not re-rounded.
 * @param {object} params { pageId, startISO, endISO, props }
 */
async function stopTimeEntry(auth, { pageId, startISO, endISO, props }) {
  await notionFetch(auth, 'PATCH', `/pages/${pageId}`, {
    properties: {
      [props.timeEntryDateProp]: {
        date: { start: startISO, end: endISO },
      },
      [props.timeEntryStatusProp]: {
        status: { name: props.timeEntryStatusDone },
      },
    },
  });
  return { ok: true };
}

/**
 * Queries a time-entries database for pages that have the "running" status.
 * Returns [{ pageId, title, startISO }], sorted by startISO descending.
 */
async function fetchRunningTimers(auth, dbId, statusProp, statusRunning, dateProp) {
  const results = [];
  let cursor;
  do {
    const body = {
      filter: { property: statusProp, status: { equals: statusRunning } },
      page_size: 100,
      ...(dateProp ? { sorts: [{ property: dateProp, direction: 'descending' }] } : {}),
      ...(cursor ? { start_cursor: cursor } : {}),
    };
    const data = await notionFetch(auth, 'POST', `/databases/${dbId}/query`, body);
    for (const page of data.results) {
      const props = page.properties || {};
      const titlePropObj = Object.values(props).find((p) => p.type === 'title');
      const title = (titlePropObj?.title || []).map((t) => t.plain_text).join('').trim() || 'Untitled';
      const datePropObj = dateProp ? props[dateProp] : null;
      const startISO = datePropObj?.date?.start ?? null;
      if (!startISO) continue;
      results.push({ pageId: page.id, title, startISO, url: page.url || '' });
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

async function fetchRecentEntries(auth, dbId, statusProp, statusDone, dateProp) {
  const body = {
    filter: { property: statusProp, status: { equals: statusDone } },
    page_size: 15,
    ...(dateProp ? { sorts: [{ property: dateProp, direction: 'descending' }] } : {}),
  };
  const data = await notionFetch(auth, 'POST', `/databases/${dbId}/query`, body);
  const results = [];
  for (const page of data.results) {
    const props = page.properties || {};
    const titlePropObj = Object.values(props).find((p) => p.type === 'title');
    const title = (titlePropObj?.title || []).map((t) => t.plain_text).join('').trim() || 'Untitled';
    const datePropObj = dateProp ? props[dateProp] : null;
    const startISO = datePropObj?.date?.start ?? null;
    const endISO = datePropObj?.date?.end ?? null;
    results.push({ pageId: page.id, title, startISO, endISO, url: page.url || '' });
  }
  return results;
}

async function deletePage(auth, pageId) {
  await notionFetch(auth, 'PATCH', `/pages/${pageId}`, { archived: true });
  return { ok: true };
}

async function updatePageProperties(auth, pageId, properties) {
  const filtered = Object.fromEntries(Object.entries(properties).filter(([, v]) => v != null));
  await notionFetch(auth, 'PATCH', `/pages/${pageId}`, { properties: splitLongTexts(filtered) });
  return { ok: true };
}

/**
 * Fetches a page's raw `properties` map, used to restore extra-field values
 * (e.g. connected project) when loading an already-running timer.
 */
async function getPageProperties(auth, pageId) {
  const data = await notionFetch(auth, 'GET', `/pages/${pageId}`);
  return data.properties || {};
}

module.exports = {
  setBaseUrl,
  NOT_SIGNED_IN,
  TIMEOUT_MESSAGE,
  notionFetch,
  accountKey,
  searchDatabases,
  getDatabaseSchema,
  fetchDatabasePages,
  listUsers,
  createTimeEntry,
  stopTimeEntry,
  fetchRunningTimers,
  fetchRecentEntries,
  deletePage,
  updatePageProperties,
  getPageProperties,
};
