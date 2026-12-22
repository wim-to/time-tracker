import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { SettingsStore, clearIdentityCache, isValidPayload, settingsOperation, MAX_PAYLOAD_BYTES } from './sync.js';

const ORIGIN = 'https://timetracker-signin.example';

/** A Durable Object namespace with one Map per name, like Cloudflare keeps one object per user. */
function fakeNamespace() {
  const stores = new Map();
  return {
    stores,
    idFromName: (name) => name,
    get(id) {
      if (!stores.has(id)) stores.set(id, new SettingsStore({ storage: memoryStorage() }));
      const store = stores.get(id);
      return { fetch: (url, init) => store.fetch(new Request(url, init)) };
    },
  };
}

function memoryStorage() {
  const data = new Map();
  return {
    data,
    get: async (key) => (data.has(key) ? structuredClone(data.get(key)) : undefined),
    put: async (key, value) => void data.set(key, structuredClone(value)),
    delete: async (key) => data.delete(key),
  };
}

/** Notion's /users/me: each token belongs to a user in a workspace, or is refused. */
function fakeNotion(users) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const token = init.headers.Authorization.replace('Bearer ', '');
    calls.push(token);
    const user = users[token];
    if (!user) return new Response(JSON.stringify({ code: 'unauthorized' }), { status: 401 });
    return new Response(JSON.stringify({ object: 'user', type: 'bot', bot: user }));
  };
  return { calls, fetchImpl };
}

const alice = { owner: { type: 'user', user: { id: 'alice' } }, workspace_id: 'ws-1', workspace_name: 'Team' };
const bob = { owner: { type: 'user', user: { id: 'bob' } }, workspace_id: 'ws-1', workspace_name: 'Team' };
const internal = { owner: { type: 'workspace', workspace: true }, workspace_id: 'ws-1' };

const payload = (updatedAt, name = 'Work') => ({ updatedAt, workspaces: [{ id: 'w', name }], theme: 'dark' });

function request(method, token, body) {
  return new Request(`${ORIGIN}/settings`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

let env;
let notion;
beforeEach(() => {
  clearIdentityCache();
  env = { SETTINGS: fakeNamespace() };
  notion = fakeNotion({ 'tok-alice': alice, 'tok-alice-phone': alice, 'tok-bob': bob, 'tok-internal': internal });
});

const call = (method, token, body) => handleRequest(request(method, token, body), env, notion.fetchImpl);

test('nothing stored yet reads as null', async () => {
  const response = await call('GET', 'tok-alice');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { payload: null });
});

test('a device stores settings and another device of the same user reads them', async () => {
  const put = await call('PUT', 'tok-alice', { payload: payload('2026-10-31T10:00:00.000Z') });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).accepted, true);
  const got = await (await call('GET', 'tok-alice-phone')).json();
  assert.deepEqual(got.payload, payload('2026-10-31T10:00:00.000Z'));
});

test('users never see each other\'s settings, and the key is workspace plus user', async () => {
  await call('PUT', 'tok-alice', { payload: payload('2026-10-31T10:00:00.000Z') });
  assert.deepEqual(await (await call('GET', 'tok-bob')).json(), { payload: null });
  assert.deepEqual([...env.SETTINGS.stores.keys()].sort(), ['ws-1:alice', 'ws-1:bob']);
});

test('an older or equally old copy is refused and the stored one is returned', async () => {
  await call('PUT', 'tok-alice', { payload: payload('2026-10-31T10:00:00.000Z', 'Newer') });
  for (const updatedAt of ['2026-10-31T09:00:00.000Z', '2026-10-31T10:00:00.000Z']) {
    const response = await call('PUT', 'tok-alice-phone', { payload: payload(updatedAt, 'Older') });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.accepted, false);
    assert.equal(body.payload.workspaces[0].name, 'Newer');
  }
});

test('delete removes the stored copy', async () => {
  await call('PUT', 'tok-alice', { payload: payload('2026-10-31T10:00:00.000Z') });
  assert.equal((await call('DELETE', 'tok-alice')).status, 200);
  assert.deepEqual(await (await call('GET', 'tok-alice')).json(), { payload: null });
});

test('an expired or missing token gets 401, an API key (not a user) gets 403', async () => {
  assert.equal((await call('GET', 'tok-expired')).status, 401);
  assert.equal((await call('GET', null)).status, 401);
  assert.equal((await call('GET', 'tok-internal')).status, 403);
  assert.equal(env.SETTINGS.stores.size, 0);
});

test('bad payloads and oversized bodies are refused before anything is stored', async () => {
  for (const body of [{ payload: { workspaces: [] } }, { payload: { updatedAt: 'yesterday', workspaces: [] } }, { payload: [] }, 'not json']) {
    assert.equal((await call('PUT', 'tok-alice', body)).status, 400);
  }
  const huge = { payload: { ...payload('2026-10-31T10:00:00.000Z'), padding: 'x'.repeat(MAX_PAYLOAD_BYTES) } };
  assert.equal((await call('PUT', 'tok-alice', huge)).status, 413);
  assert.deepEqual(await (await call('GET', 'tok-alice')).json(), { payload: null });
});

test('Notion is asked who a token belongs to once, not on every sync', async () => {
  await call('GET', 'tok-alice');
  await call('GET', 'tok-alice');
  await call('PUT', 'tok-alice', { payload: payload('2026-10-31T10:00:00.000Z') });
  assert.deepEqual(notion.calls, ['tok-alice']);
});

test('only other methods are refused', async () => {
  assert.equal((await call('POST', 'tok-alice', {})).status, 405);
});

test('a device whose clock is far ahead cannot lock the others out', async () => {
  const stored = new Map();
  const storage = { get: async (k) => stored.get(k), put: async (k, v) => stored.set(k, v), delete: async (k) => stored.delete(k) };
  const now = Date.parse('2026-12-04T10:00:00.000Z');
  const put = (updatedAt, workspaces = []) => settingsOperation(storage, 'PUT', { payload: { updatedAt, workspaces } }, now);

  const ahead = await put('2031-01-01T00:00:00.000Z');
  assert.equal(ahead.status, 400);
  assert.deepEqual(await ahead.json(), { error: 'clock_ahead' });
  assert.equal(stored.size, 0);
  // A few minutes fast is a normal clock.
  assert.equal((await put('2026-12-04T10:05:00.000Z')).status, 200);

  // A far-future copy stored before this check gives way to the next push.
  stored.set([...stored.keys()][0], { updatedAt: '2031-01-01T00:00:00.000Z', workspaces: [] });
  const next = await put('2026-12-04T09:59:00.000Z', [{ id: 'a' }]);
  assert.equal(next.status, 200);
  assert.equal([...stored.values()][0].updatedAt, '2026-12-04T09:59:00.000Z');
});

test('a push based on a copy that has changed since is refused, whatever its date', async () => {
  const T1 = '2026-10-31T10:00:00.000Z';
  const T2 = '2026-10-31T11:00:00.000Z';
  const T3 = '2026-10-31T12:00:00.000Z';
  assert.equal((await call('PUT', 'tok-alice', { payload: payload(T1, 'First'), base: null })).status, 200);
  assert.equal((await call('PUT', 'tok-alice-phone', { payload: payload(T2, 'Phone'), base: T1 })).status, 200);
  // The PC still thinks T1 is stored: it gets the phone's copy to merge with first.
  const refused = await call('PUT', 'tok-alice', { payload: payload(T3, 'PC'), base: T1 });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).payload.workspaces[0].name, 'Phone');
  assert.equal((await call('PUT', 'tok-alice', { payload: payload(T3, 'PC'), base: null })).status, 409);
  assert.equal((await call('PUT', 'tok-alice', { payload: payload(T3, 'PC'), base: T2 })).status, 200);
  // Deleted on the server since: nothing to lose, so it is stored again.
  await call('DELETE', 'tok-alice');
  assert.equal((await call('PUT', 'tok-alice', { payload: payload(T3, 'PC'), base: T2 })).status, 200);
  // App versions that don't send a base keep "newer wins".
  assert.equal((await call('PUT', 'tok-alice', { payload: payload('2026-10-31T13:00:00.000Z', 'Old app') })).status, 200);
});

test('a body that announces itself as oversized is refused without reading it', async () => {
  const big = new Request(`${ORIGIN}/timer`, { method: 'POST', headers: { Authorization: 'Bearer tok-alice', 'Content-Length': String(MAX_PAYLOAD_BYTES + 1) }, body: '{}' });
  assert.equal((await handleRequest(big, env, notion.fetchImpl)).status, 413);
  assert.equal(notion.calls.length, 0);
});

test('payload check', () => {
  assert.equal(isValidPayload(payload('2026-10-31T10:00:00.000Z')), true);
  assert.equal(isValidPayload(null), false);
  assert.equal(isValidPayload({ updatedAt: '2026-10-31T10:00:00.000Z', workspaces: [null, 1, 'x'] }), false);
});

test('a device with a wrong clock still gets its change stored, under a date the others follow', async () => {
  const stored = new Map();
  const storage = { get: async (k) => stored.get(k), put: async (k, v) => stored.set(k, v), delete: async (k) => stored.delete(k) };
  const now = Date.parse('2026-12-04T10:00:00.000Z');
  const put = async (updatedAt, base, name) => {
    const res = await settingsOperation(storage, 'PUT', { payload: { updatedAt, workspaces: [{ id: 'a', name }] }, base }, now);
    return [res.status, (await res.json()).payload];
  };
  // Years ahead: stored under the server's time.
  let [status, settings] = await put('2031-01-01T00:00:00.000Z', null, 'Ahead');
  assert.deepEqual([status, settings.updatedAt, settings.workspaces[0].name], [200, '2026-12-04T10:00:00.000Z', 'Ahead']);
  // Years behind: just after the copy it was made on.
  [status, settings] = await put('2020-01-01T00:00:00.000Z', settings.updatedAt, 'Behind');
  assert.deepEqual([status, settings.updatedAt, settings.workspaces[0].name], [200, '2026-12-04T10:00:00.001Z', 'Behind']);
  assert.deepEqual([...stored.values()][0], settings);
  // A wrong date doesn't get around the check that the copy hasn't changed since.
  assert.equal((await put('2031-01-01T00:00:00.000Z', '2026-12-04T10:00:00.000Z', 'Late'))[0], 409);
  // Also not when the stored copy itself is dated far ahead (from before this check).
  stored.set([...stored.keys()][0], { updatedAt: '2031-01-01T00:00:00.000Z', workspaces: [{ id: 'b' }] });
  assert.equal((await put('2026-12-04T09:00:00.000Z', null, 'New'))[0], 409);
  [status, settings] = await put('2026-12-04T09:00:00.000Z', '2031-01-01T00:00:00.000Z', 'Merged');
  assert.deepEqual([status, settings.updatedAt], [200, '2026-12-04T09:00:00.000Z']);
});
