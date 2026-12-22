// Keeps one Notion account's settings out of another's.
//
// Workspaces (their Notion database ids, property names and presets), the last used workspace,
// the running timer and the two sync times belong to the Notion account that was signed in when
// they were made. They stay on this PC when the user signs out, so signing in again picks up
// where it left off. Signing in to a *different* account (another Notion user, or the same user
// in another Notion workspace) used to keep them too: the app then showed the first account's
// workspaces and, with sync on, uploaded them as the second account's settings.
//
// So the settings file remembers whose they are (`dataAccount`), and on a sign-in to another
// account they are set aside under that account (`otherAccountsData`) and the new account starts
// with what was set aside for it earlier, or with nothing. Theme, language and formats are synced,
// so they are set aside and come back too: one account's would be sent to the devices of the
// other. An account that is new here starts with the ones in use. The window options are this PC's.
//
// The account is "<Notion workspace id>:<Notion user id>", the same pair the sync server files
// the synced settings under (worker/src/sync.js). Electron-free, so it's unit tested
// (accountData.test.cjs) with a fake store.

/** Whose the account-bound settings in the file are. Only this module writes it. */
const OWNER_FIELD = 'dataAccount';
/** The account-bound settings of accounts that are not signed in now, by account. */
const SAVED_FIELD = 'otherAccountsData';
/** Settings fields only this module may write (store:set refuses them from the renderer). */
const PROTECTED_FIELDS = [OWNER_FIELD, SAVED_FIELD];

/** What a new account starts with. The running timer is not set aside: Notion knows it. */
const EMPTY = {
  workspaces: [],
  lastUsedWorkspaceId: null,
  settingsUpdatedAt: null,
  lastSyncedUpdatedAt: null,
  // The settings as they were when this PC was last in step with the server (src/lib/syncDecision.js).
  syncedSettings: null,
  // Settings on their way to the server, until it is known that they arrived (store/useStore.js).
  sentSettings: null,
};
/** Synced settings that say nothing about an account by themselves, with their defaults. */
const PREFERENCES = {
  theme: 'auto',
  locale: 'system',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  showNotionLink: true,
  showArchiveAction: true,
};
const PREFERENCE_FIELDS = Object.keys(PREFERENCES);
const KEPT_FIELDS = Object.keys(EMPTY);
const ACCOUNT_BOUND_FIELDS = [...KEPT_FIELDS, ...PREFERENCE_FIELDS, 'activeTimer'];

/**
 * The account a Notion sign-in belongs to, from Notion's answer to GET /v1/users/me.
 * `fallbackWorkspaceId` is the workspace id the sign-in itself came with. Null when Notion's
 * answer doesn't say.
 */
function accountKeyFrom(me, fallbackWorkspaceId = null) {
  const userId = me?.bot?.owner?.type === 'user' ? me.bot.owner.user?.id : null;
  const workspaceId = me?.bot?.workspace_id || fallbackWorkspaceId;
  if (typeof userId !== 'string' || !userId || typeof workspaceId !== 'string' || !workspaceId) return null;
  return `${workspaceId}:${userId}`;
}

/**
 * `beforeSwitch` ends the previous account's sign-in, just before its settings are replaced. The
 * sign-in and the settings are saved separately; when the app or the PC stops in between, nobody
 * is signed in, instead of one account with the other's settings. It returns how to undo that.
 */
function createAccountData(store, { beforeSwitch = () => () => {} } = {}) {
  // Goes up when another account's settings are put in place. The UI hears about that a moment
  // later; until then what it sends is still the previous account's (isCurrent).
  let version = 1;

  const owner = () => {
    const value = store.get(OWNER_FIELD);
    return typeof value === 'string' && value ? value : null;
  };

  /**
   * Records that the settings in the file are `key`'s, when nobody is recorded yet (an install
   * from before this existed). Returns whether it was recorded.
   */
  function adopt(key) {
    if (!key || owner()) return false;
    store.set(OWNER_FIELD, key);
    return true;
  }

  /**
   * Call when `key` has signed in, before anything uses the new sign-in.
   *  - 'same':     the settings are this account's; nothing changes.
   *  - 'adopted':  nobody was recorded yet; the settings are kept and are this account's now.
   *  - 'switched': they were another account's. Those are set aside, and this account has the
   *                settings it had here before, or none.
   */
  function signedInAs(key) {
    if (typeof key !== 'string' || !key) throw new Error('No Notion account to keep the settings under');
    const previous = owner();
    if (!previous) {
      store.set(OWNER_FIELD, key);
      return 'adopted';
    }
    if (previous === key) return 'same';

    const stored = store.get(SAVED_FIELD);
    const saved = stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...stored } : {};
    const workspaces = store.get('workspaces');
    if (Array.isArray(workspaces) && workspaces.length > 0) {
      saved[previous] = {
        ...Object.fromEntries(KEPT_FIELDS.map((field) => [field, store.get(field) ?? EMPTY[field]])),
        preferences: Object.fromEntries(PREFERENCE_FIELDS.map((field) => [field, store.get(field) ?? PREFERENCES[field]])),
      };
    } else {
      // Nothing worth keeping; don't leave an older copy behind either.
      delete saved[previous];
    }
    const mine = saved[key] && typeof saved[key] === 'object' ? { ...saved[key] } : {};
    delete saved[key];
    // Set aside by a version that left them out: as they were last synced.
    const known = mine.preferences ?? mine.syncedSettings;
    // Versions up to 1.12 kept neither. The other account's must not be sent to this one's devices:
    // the defaults, and a date from just before the last sync, so the next one takes the server's.
    const preferences = known ?? (Array.isArray(mine.workspaces) ? PREFERENCES : {});
    const inStep = !!mine.settingsUpdatedAt && mine.settingsUpdatedAt === mine.lastSyncedUpdatedAt;
    if (!known && inStep) {
      const before = new Date(Date.parse(mine.lastSyncedUpdatedAt) - 1).toISOString();
      Object.assign(mine, { settingsUpdatedAt: before, lastSyncedUpdatedAt: before });
    }

    // In one write: when the app or the PC stops halfway, the file has either account's settings
    // with the right owner, never one account's settings gone or under the other's name.
    const undo = beforeSwitch();
    const switched = {
      ...Object.fromEntries(KEPT_FIELDS.map((field) => [field, mine[field] ?? EMPTY[field]])),
      ...Object.fromEntries(PREFERENCE_FIELDS.filter((field) => preferences[field] != null).map((field) => [field, preferences[field]])),
      // The running timer is a page in the other account's Notion.
      activeTimer: null,
      [SAVED_FIELD]: saved,
      [OWNER_FIELD]: key,
    };
    try {
      store.set(switched);
    } catch (error) {
      undo();
      throw error;
    }
    // The other account's settings are in place from here on, whatever goes wrong after this.
    version += 1;
    if (Object.keys(saved).length === 0) {
      try {
        store.delete(SAVED_FIELD);
      } catch {
        // Only tidying up: an empty list is as good as none.
      }
    }
    return 'switched';
  }

  /** The settings as the renderer sees them: without whose they are or the other accounts' settings. */
  function forRenderer(all) {
    const view = { ...all };
    for (const field of PROTECTED_FIELDS) delete view[field];
    return view;
  }

  return {
    owner,
    adopt,
    signedInAs,
    forRenderer,
    /** Which account's settings are in place, as a number to hand to the UI with them. */
    version: () => version,
    /** Whether something the UI sends with `seen` is about the account whose settings are in place. */
    isCurrent: (seen) => seen === version,
    /** Whether settings field `key` (also as "field.inner") belongs to an account, not to this PC. */
    isAccountBound: (key) => ACCOUNT_BOUND_FIELDS.includes(String(key).split('.')[0]),
  };
}

module.exports = { accountKeyFrom, createAccountData, PROTECTED_FIELDS, OWNER_FIELD, SAVED_FIELD };
