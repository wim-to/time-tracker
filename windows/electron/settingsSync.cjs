// Settings sync with the sign-in server (worker/src/sync.js): reads, stores and deletes this
// Notion user's synced settings. Sends the Notion token so the server knows whose settings they
// are; renews it once when the server answers 401, like notionClient.cjs does with Notion.
// Electron-free, so it's unit tested (settingsSync.test.cjs).

const { AUTH_SERVER_URL, NOT_SIGNED_IN } = require('./notionAuth.cjs');

/** How long the server may take. Without a limit a stalled connection stopped all syncing until a restart. */
const REQUEST_TIMEOUT_MS = 30_000;

function createSettingsSync({ auth, serverUrl = AUTH_SERVER_URL, fetchImpl = (...args) => fetch(...args), timeoutMs = REQUEST_TIMEOUT_MS }) {
  async function request(method, body) {
    let token = auth.token();
    if (!token) throw new Error(NOT_SIGNED_IN);
    for (let renewed = false; ; renewed = true) {
      let response;
      try {
        response = await fetchImpl(new URL('/settings', serverUrl), {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new Error(`Network error reaching the sync server: ${err.message}`, { cause: err });
      }
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 && !renewed) {
        token = await auth.refresh(token);
        if (!token) throw new Error(NOT_SIGNED_IN);
        continue;
      }
      // 409: the server has another copy; it comes back in `payload`.
      if (response.ok || response.status === 409) return data;
      throw new Error(`Settings sync failed (${data.error || `HTTP ${response.status}`})`);
    }
  }

  return {
    /** The stored settings payload, or null. */
    get: async () => {
      const data = await request('GET');
      // Not the server's answer (a proxy's page): it must not read as "nothing stored yet".
      if (!data || typeof data !== 'object' || !('payload' in data)) throw new Error('Settings sync failed (unreadable answer)');
      return data.payload ?? null;
    },
    /**
     * Stores `payload`: { accepted, payload }. `base` is the updatedAt of the server's copy the
     * changes were made on (null: there was none). When the server has another copy by now, it
     * refuses and answers with that one, so its changes can be merged in first.
     */
    put: async (payload, base) => {
      const data = await request('PUT', { payload, base });
      return { accepted: data.accepted === true, payload: data.payload ?? null };
    },
    remove: async () => {
      await request('DELETE');
    },
  };
}

/** A payload the renderer may send: an object with an ISO updatedAt and a workspaces list. */
function isSyncPayload(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.updatedAt === 'string' &&
    Array.isArray(value.workspaces)
  );
}

module.exports = { createSettingsSync, isSyncPayload };
