const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { notionFetch, accountKey, createTimeEntry, updatePageProperties, setBaseUrl, NOT_SIGNED_IN, TIMEOUT_MESSAGE } = require('./notionClient.cjs');

// Replaces global fetch with a queue of answers, and records the Authorization headers sent.
let realFetch;
let sent;
function answer(...responses) {
  const queue = [...responses];
  globalThis.fetch = async (_url, init) => {
    sent.push(init.headers.Authorization);
    const [status, body] = queue.shift();
    return new Response(JSON.stringify(body), { status });
  };
}
beforeEach(() => {
  realFetch = globalThis.fetch;
  sent = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function auth(token, renewed) {
  const calls = [];
  return {
    calls,
    token: () => token,
    refresh: async (failed) => {
      calls.push(failed);
      return renewed;
    },
  };
}

test('an expired token is renewed once and the call retried', async () => {
  answer([401, { message: 'API token is invalid.' }], [200, { ok: 1 }]);
  const a = auth('old', 'new');
  assert.deepEqual(await notionFetch(a, 'GET', '/users/me'), { ok: 1 });
  assert.deepEqual(a.calls, ['old']);
  assert.deepEqual(sent, ['Bearer old', 'Bearer new']);
});

test('when the token cannot be renewed the call fails as "not signed in"', async () => {
  answer([401, { message: 'API token is invalid.' }]);
  await assert.rejects(notionFetch(auth('old', null), 'GET', '/users/me'), { message: NOT_SIGNED_IN });
});

test('a second 401 right after renewing is reported instead of looping', async () => {
  answer([401, {}], [401, { message: 'API token is invalid.' }]);
  const a = auth('old', 'new');
  await assert.rejects(notionFetch(a, 'GET', '/users/me'), { message: 'API token is invalid.' });
  assert.equal(a.calls.length, 1);
});

test('without a sign-in nothing is sent', async () => {
  answer();
  await assert.rejects(notionFetch(auth('', null), 'GET', '/users/me'), { message: NOT_SIGNED_IN });
  assert.deepEqual(sent, []);
});

test('a request Notion does not answer in time fails with a clear message', async () => {
  // Like the real fetch: never answers, and rejects when its signal fires.
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  // The limit's own timer doesn't keep Node.js running; in a test something else has to.
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    await assert.rejects(notionFetch(auth('tok', null), 'GET', '/users/me', undefined, { timeoutMs: 30 }), { message: TIMEOUT_MESSAGE });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('every request carries a time limit', async () => {
  let signal;
  globalThis.fetch = async (_url, init) => {
    signal = init.signal;
    return new Response('{}', { status: 200 });
  };
  await notionFetch(auth('tok', null), 'GET', '/users/me');
  assert.ok(signal instanceof AbortSignal);
});

test('calls go to Notion itself whatever the environment says, unless a development run sets another address', async () => {
  const urls = [];
  const record = () => {
    globalThis.fetch = async (url) => {
      urls.push(url);
      return new Response('{}', { status: 200 });
    };
  };
  const before = process.env.NOTION_API_BASE_URL;
  process.env.NOTION_API_BASE_URL = 'http://localhost:4010/v1';
  try {
    record();
    await notionFetch('token', 'GET', '/users/me');
    setBaseUrl('http://localhost:4010/v1');
    await notionFetch('token', 'GET', '/users/me');
    setBaseUrl(null);
    await notionFetch('token', 'GET', '/users/me');
  } finally {
    setBaseUrl(null);
    if (before === undefined) delete process.env.NOTION_API_BASE_URL;
    else process.env.NOTION_API_BASE_URL = before;
  }
  assert.deepEqual(urls, [
    'https://api.notion.com/v1/users/me',
    'http://localhost:4010/v1/users/me',
    'https://api.notion.com/v1/users/me',
  ]);
});

test('the account of a sign-in is its Notion workspace and user', async () => {
  answer([200, { bot: { owner: { type: 'user', user: { id: 'user-1' } }, workspace_id: 'ws-1' } }]);
  assert.equal(await accountKey('the-token'), 'ws-1:user-1');
  assert.deepEqual(sent, ['Bearer the-token']);
});

test('a sign-in Notion says nothing about has no account', async () => {
  answer([200, { bot: { owner: { type: 'workspace' } } }]);
  await assert.rejects(accountKey('the-token', 'ws-1'), /which account/);
});

const entry = {
  dbId: 'db',
  title: 'Meeting',
  startISO: '2026-12-01T10:00:00.000+01:00',
  props: { timeEntryTitleProp: 'Name', timeEntryDateProp: 'Date', timeEntryStatusProp: 'Status', timeEntryStatusRunning: 'Running' },
};

test('creating an entry is not repeated after a server error: the first try may have made it', async () => {
  answer([502, {}], [200, { id: 'second' }]);
  await assert.rejects(createTimeEntry('tok', entry), /HTTP 502/);
  assert.equal(sent.length, 1);
});

test('creating an entry is tried again when Notion was too busy to take it', async () => {
  answer([429, {}], [200, { id: 'p1' }]);
  assert.deepEqual(await createTimeEntry('tok', entry), { pageId: 'p1' });
});

test('text longer than Notion takes in one piece is split without breaking a character', async () => {
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response('{"id":"p1"}', { status: 200 });
  };
  const long = `${'a'.repeat(1999)}😀${'b'.repeat(2500)}`;
  await createTimeEntry('tok', { ...entry, title: long, extra: { Note: { rich_text: [{ text: { content: long } }] }, Tag: { select: { name: 'x' } } } });
  await updatePageProperties('tok', 'p1', { Name: { title: [{ text: { content: long } }] }, Other: { rich_text: [] } });
  const pieces = [bodies[0].properties.Name.title, bodies[0].properties.Note.rich_text, bodies[1].properties.Name.title];
  for (const piece of pieces) {
    assert.equal(piece.map((p) => p.text.content).join(''), long);
    assert.ok(piece.every((p) => p.text.content.length <= 2000 && p.text.content.isWellFormed()));
  }
  assert.deepEqual(bodies[0].properties.Tag, { select: { name: 'x' } });
  assert.deepEqual(bodies[1].properties.Other, { rich_text: [] });
});
