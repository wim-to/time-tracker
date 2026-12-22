const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  createNotionSession,
  createPkce,
  listenForCallback,
  SIGN_IN_CANCELLED,
} = require('./notionAuth.cjs');

const AUTH = 'https://auth.example.test';

function memoryTokens(initial = null) {
  let session = initial;
  return { get: () => session, set: (value) => { session = value; } };
}

/** A fake sign-in server: answers by path, records the bodies it got. */
function fakeServer(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    const [status, data] = await routes[path](body);
    return new Response(JSON.stringify(data), { status });
  };
  return { calls, fetchImpl };
}

/** Plays the browser: follows the start URL the app opened back to the local callback. */
function browserReturning(params) {
  const opened = [];
  const openBrowser = async (url) => {
    opened.push(new URL(url));
    const port = new URL(url).searchParams.get('port');
    const query = new URLSearchParams(params).toString();
    // Like a browser, without waiting for the app to finish.
    fetch(`http://127.0.0.1:${port}/callback?${query}`).then((r) => r.text());
  };
  return { opened, openBrowser };
}

test('the challenge is the sha256 of the verifier, both URL-safe', () => {
  const { verifier, challenge } = createPkce();
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
});

test('sign-in opens the server with a local port, swaps the code and saves the tokens', async () => {
  const tokens = memoryTokens();
  const changes = [];
  const server = fakeServer({
    '/token': () => [200, { access_token: 'ntn_new', refresh_token: 'nrt_new', workspace_name: 'Team', workspace_id: 'w1' }],
  });
  const browser = browserReturning({ code: 'the-code', state: 'the-state' });
  const session = createNotionSession({
    tokens,
    openBrowser: browser.openBrowser,
    onChange: (reason) => changes.push(reason),
    authUrl: AUTH,
    fetchImpl: server.fetchImpl,
  });

  const account = await session.signIn();

  assert.deepEqual(account, { workspaceName: 'Team' });
  const start = browser.opened[0];
  assert.equal(start.origin + start.pathname, `${AUTH}/start`);
  assert.equal(start.searchParams.get('platform'), 'windows');
  assert.ok(Number(start.searchParams.get('port')) > 1023);
  const { body } = server.calls[0];
  assert.equal(body.code, 'the-code');
  assert.equal(body.state, 'the-state');
  assert.equal(crypto.createHash('sha256').update(body.verifier).digest('base64url'), start.searchParams.get('challenge'));
  assert.deepEqual(tokens.get(), { accessToken: 'ntn_new', refreshToken: 'nrt_new', workspaceName: 'Team', workspaceId: 'w1' });
  assert.equal(session.token(), 'ntn_new');
  assert.deepEqual(changes, ['signedIn']);
});

test('clicking Cancel on Notion\'s page ends the sign-in quietly, without asking the server', async () => {
  const server = fakeServer({});
  const session = createNotionSession({
    tokens: memoryTokens(),
    openBrowser: browserReturning({ error: 'access_denied', state: 's' }).openBrowser,
    authUrl: AUTH,
    fetchImpl: server.fetchImpl,
  });
  await assert.rejects(session.signIn(), { message: SIGN_IN_CANCELLED });
  assert.equal(server.calls.length, 0);
});

test('a sign-in can be cancelled from the app while the browser is open', async () => {
  const session = createNotionSession({
    tokens: memoryTokens(),
    openBrowser: async () => {},
    authUrl: AUTH,
    fetchImpl: fakeServer({}).fetchImpl,
  });
  const signingIn = session.signIn();
  setTimeout(() => session.cancelSignIn(), 20);
  await assert.rejects(signingIn, { message: SIGN_IN_CANCELLED });
});

test('a refused code is reported and nothing is saved', async () => {
  const tokens = memoryTokens();
  const session = createNotionSession({
    tokens,
    openBrowser: browserReturning({ code: 'c', state: 's' }).openBrowser,
    authUrl: AUTH,
    fetchImpl: fakeServer({ '/token': () => [400, { error: 'invalid_grant' }] }).fetchImpl,
  });
  await assert.rejects(session.signIn(), /invalid_grant/);
  assert.equal(tokens.get(), null);
});

test('the local listener only answers /callback and gives up after its timeout', async () => {
  const listener = listenForCallback({ timeoutMs: 50 });
  const port = await listener.ready;
  const other = await fetch(`http://127.0.0.1:${port}/favicon.ico`);
  assert.equal(other.status, 404);
  await assert.rejects(listener.result, { message: SIGN_IN_CANCELLED });
});

test('refresh swaps the refresh token once for several requests at the same time', async () => {
  const tokens = memoryTokens({ accessToken: 'old', refreshToken: 'nrt_old', workspaceName: 'Team', workspaceId: 'w1' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const server = fakeServer({
    '/refresh': async () => { await gate; return [200, { access_token: 'new', refresh_token: 'nrt_new' }]; },
  });
  const session = createNotionSession({ tokens, openBrowser: async () => {}, authUrl: AUTH, fetchImpl: server.fetchImpl });

  const results = Promise.all([session.refresh('old'), session.refresh('old'), session.refresh('old')]);
  release();
  assert.deepEqual(await results, ['new', 'new', 'new']);
  assert.equal(server.calls.length, 1);
  assert.deepEqual(server.calls[0].body, { refresh_token: 'nrt_old' });
  // The workspace name is kept when the refresh answer leaves it out.
  assert.deepEqual(tokens.get(), { accessToken: 'new', refreshToken: 'nrt_new', workspaceName: 'Team', workspaceId: 'w1' });
  // A request that failed with the old token after the refresh just gets the new one.
  assert.equal(await session.refresh('old'), 'new');
  assert.equal(server.calls.length, 1);
});

test('a refused refresh token signs out and tells the UI', async () => {
  const tokens = memoryTokens({ accessToken: 'old', refreshToken: 'nrt_old', workspaceName: 'Team' });
  const changes = [];
  const session = createNotionSession({
    tokens,
    openBrowser: async () => {},
    onChange: (reason) => changes.push(reason),
    authUrl: AUTH,
    fetchImpl: fakeServer({ '/refresh': () => [400, { error: 'invalid_grant' }] }).fetchImpl,
  });
  assert.equal(await session.refresh('old'), null);
  assert.equal(tokens.get(), null);
  assert.equal(session.account(), null);
  assert.deepEqual(changes, ['expired']);
});

test('a server problem during refresh keeps the sign-in', async () => {
  const tokens = memoryTokens({ accessToken: 'old', refreshToken: 'nrt_old', workspaceName: 'Team' });
  const session = createNotionSession({
    tokens,
    openBrowser: async () => {},
    authUrl: AUTH,
    fetchImpl: fakeServer({ '/refresh': () => [502, { error: 'notion_error' }] }).fetchImpl,
  });
  await assert.rejects(session.refresh('old'), /renew/);
  assert.equal(tokens.get().accessToken, 'old');
});

test('signing out forgets the tokens', () => {
  const tokens = memoryTokens({ accessToken: 'a', refreshToken: 'r', workspaceName: 'Team' });
  const changes = [];
  const session = createNotionSession({ tokens, openBrowser: async () => {}, onChange: (r) => changes.push(r), authUrl: AUTH });
  assert.deepEqual(session.account(), { workspaceName: 'Team' });
  session.signOut();
  assert.equal(session.token(), '');
  assert.deepEqual(changes, ['signedOut']);
});

test('signing out while a refresh is under way stays signed out', async () => {
  const tokens = memoryTokens({ accessToken: 'old', refreshToken: 'nrt_old', workspaceName: 'Team' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const changes = [];
  const session = createNotionSession({
    tokens,
    openBrowser: async () => {},
    onChange: (reason) => changes.push(reason),
    authUrl: AUTH,
    fetchImpl: fakeServer({
      '/refresh': async () => { await gate; return [200, { access_token: 'new', refresh_token: 'nrt_new' }]; },
    }).fetchImpl,
  });

  const refreshing = session.refresh('old');
  session.signOut();
  release();

  assert.equal(await refreshing, null);
  assert.equal(tokens.get(), null);
  assert.equal(session.account(), null);
  assert.deepEqual(changes, ['signedOut']);
});

test('a refresh answer for an older sign-in does not replace a newer one', async () => {
  const tokens = memoryTokens({ accessToken: 'old', refreshToken: 'nrt_old', workspaceName: 'Team' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const changes = [];
  const session = createNotionSession({
    tokens,
    openBrowser: async () => {},
    onChange: (reason) => changes.push(reason),
    authUrl: AUTH,
    fetchImpl: fakeServer({ '/refresh': async () => { await gate; return [400, { error: 'invalid_grant' }]; } }).fetchImpl,
  });

  const refreshing = session.refresh('old');
  // The user signed in again in the meantime.
  tokens.set({ accessToken: 'fresh', refreshToken: 'nrt_fresh', workspaceName: 'Other' });
  release();

  // The request that was waiting belongs to the old sign-in: it does not get the new token.
  assert.equal(await refreshing, null);
  assert.equal(tokens.get().refreshToken, 'nrt_fresh');
  assert.deepEqual(changes, []);
});

/** A session whose browser comes straight back, signing in as `next` (the /token answer). */
function sessionSigningInAs(tokens, next, extra = {}) {
  const routes = { '/token': () => [200, next], ...extra.routes };
  const server = fakeServer(routes);
  const session = createNotionSession({
    tokens,
    openBrowser: browserReturning({ code: 'the-code', state: 'the-state' }).openBrowser,
    authUrl: AUTH,
    fetchImpl: server.fetchImpl,
    ...extra.options,
  });
  return { session, server };
}

test('a request started under one sign-in never gets the token of the next one', async () => {
  const tokens = memoryTokens({ accessToken: 'a-token', refreshToken: 'a-refresh', workspaceName: 'Work' });
  const { session, server } = sessionSigningInAs(tokens, { access_token: 'b-token', refresh_token: 'b-refresh', workspace_name: 'Home' });

  // A request reads its token, then the user signs out and signs in to another account.
  const held = session.token();
  assert.equal(held, 'a-token');
  session.signOut();
  await session.signIn();
  assert.equal(session.token(), 'b-token');

  // Notion refuses the old token: the old request must not go on with the new account's token.
  assert.equal(await session.refresh(held), null);
  assert.equal(server.calls.filter((c) => c.path === '/refresh').length, 0);
  assert.equal(tokens.get().accessToken, 'b-token');
});

test('choosing another account without signing out first also cuts off earlier requests', async () => {
  const tokens = memoryTokens({ accessToken: 'a-token', refreshToken: 'a-refresh', workspaceName: 'Work' });
  const { session } = sessionSigningInAs(tokens, { access_token: 'b-token', refresh_token: 'b-refresh', workspace_name: 'Home' });
  const held = session.token();
  await session.signIn();
  assert.equal(await session.refresh(held), null);
  // A request of the new sign-in still renews as usual.
  assert.equal(await session.refresh('some-other-token'), 'b-token');
});

test('a refresh under way when another account signs in is not shared with the new sign-in', async () => {
  const tokens = memoryTokens({ accessToken: 'a-token', refreshToken: 'a-refresh', workspaceName: 'Work' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { session, server } = sessionSigningInAs(
    tokens,
    { access_token: 'b-token', refresh_token: 'b-refresh', workspace_name: 'Home' },
    {
      routes: {
        '/refresh': async (body) => {
          if (body.refresh_token === 'a-refresh') { await gate; return [200, { access_token: 'a-renewed', refresh_token: 'a-refresh-2' }]; }
          return [200, { access_token: 'b-renewed', refresh_token: 'b-refresh-2' }];
        },
      },
    },
  );

  const oldRefresh = session.refresh(session.token());
  await session.signIn();
  // The new account's own request renews with its own refresh token, not the one under way.
  assert.equal(await session.refresh(session.token()), 'b-renewed');
  release();
  assert.equal(await oldRefresh, null);
  assert.equal(tokens.get().accessToken, 'b-renewed');
  assert.deepEqual(server.calls.filter((c) => c.path === '/refresh').map((c) => c.body.refresh_token), ['a-refresh', 'b-refresh']);
});

test('the sign-in is only saved after beforeSignIn, and not at all when that fails', async () => {
  const tokens = memoryTokens({ accessToken: 'a-token', refreshToken: 'a-refresh', workspaceName: 'Work' });
  const seen = [];
  const changes = [];
  const options = {
    onChange: (reason) => changes.push(reason),
    beforeSignIn: async (session) => {
      // The previous sign-in is still the stored one at this point.
      seen.push({ next: session.accessToken, workspaceId: session.workspaceId, stored: tokens.get().accessToken });
    },
  };
  const ok = sessionSigningInAs(tokens, { access_token: 'b-token', refresh_token: 'b-refresh', workspace_name: 'Home', workspace_id: 'w2' }, { options });
  await ok.session.signIn();
  assert.deepEqual(seen, [{ next: 'b-token', workspaceId: 'w2', stored: 'a-token' }]);
  assert.equal(tokens.get().accessToken, 'b-token');
  assert.deepEqual(changes, ['signedIn']);

  const failing = sessionSigningInAs(tokens, { access_token: 'c-token', refresh_token: 'c-refresh', workspace_name: 'Third' }, {
    options: { onChange: (reason) => changes.push(reason), beforeSignIn: async () => { throw new Error('Notion did not say'); } },
  });
  await assert.rejects(failing.session.signIn(), /did not say/);
  assert.equal(tokens.get().accessToken, 'b-token');
  assert.deepEqual(changes, ['signedIn']);
});

test('the new sign-in cannot be saved and the previous one is already gone: the UI hears that nobody is signed in', async () => {
  const tokens = memoryTokens({ accessToken: 'a-token', refreshToken: 'a-refresh', workspaceName: 'Work' });
  const save = tokens.set;
  tokens.set = (value) => { if (value) throw new Error('disk full'); save(value); };
  const changes = [];
  const { session } = sessionSigningInAs(tokens, { access_token: 'b-token', refresh_token: 'b-refresh', workspace_name: 'Home' }, {
    options: { onChange: (reason) => changes.push(reason), beforeSignIn: async () => tokens.set(null) },
  });
  await assert.rejects(session.signIn(), /disk full/);
  assert.equal(session.account(), null);
  assert.deepEqual(changes, ['signedOut']);
});
