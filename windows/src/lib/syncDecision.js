// The rules of settings sync, the same as in the Android app (`data/repository/SyncDecision.kt`):
// what a sync does, how two sets of changes are merged and how a change is dated.

/**
 * What a settings sync should do, given this device's state and the copy on the sync server
 * (null when there is none yet).
 *
 *  - 'pull':  the server has other settings and nothing was changed here; take them.
 *  - 'push':  this device has changes, made on the copy the server still has; or the server is
 *             empty and this device has something to share.
 *  - 'merge': both sides changed since they were last in step (mergeSettings), or the server's
 *             copy is older than the one this device was in step with. The copy was deleted then,
 *             and a device that had been away put its old settings there.
 *  - 'none':  nothing to do.
 *
 * A device that never synced and has no workspaces always takes the server's settings, also when
 * its theme or language was already changed: pushing its empty list would wipe the other devices.
 * For the same reason it leaves an empty server empty: the copy there may just have been deleted,
 * and devices that were in step with it still have their workspaces.
 *
 * @param {{ settingsUpdatedAt: string|null, lastSyncedUpdatedAt: string|null, hasSettings: boolean }} local
 * @param {{ updatedAt: string }|null} remote
 */
export function syncDecision(local, remote) {
  const { settingsUpdatedAt: localAt, lastSyncedUpdatedAt: syncedAt, hasSettings } = local;
  if (!remote) return syncedAt || hasSettings ? 'push' : 'none';
  if (!syncedAt && !hasSettings) return 'pull';
  const changedHere = localAt ? localAt !== syncedAt : hasSettings;
  if (startedAgain(local, remote)) return 'merge';
  if (!changedHere) return remote.updatedAt === localAt ? 'none' : 'pull';
  return remote.updatedAt === syncedAt ? 'push' : 'merge';
}

/** The server's copy never gets an older date, so an older one is another copy. */
const startedAgain = (local, remote) => !!local.lastSyncedUpdatedAt && remote.updatedAt < local.lastSyncedUpdatedAt;

/**
 * The copy both sides changed since, for mergeSettings; null when there is none. An older copy
 * that was put on the server again says nothing about what was deleted since.
 */
export const mergeBase = (local, remote) => (startedAgain(local, remote) ? null : local.syncedSettings);

/** The server refuses dates further ahead than this (worker/src/sync.js, CLOCK_SKEW_MS). */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

/** True when the server would refuse `stamp` as being in the future. */
export const isFarAhead = (stamp, now = Date.now()) => Date.parse(stamp) > now + CLOCK_SKEW_MS;

/**
 * The date for a change: now, but always later than the dates it follows (`known`), so a device
 * with a slow clock doesn't make its change look older than what it was made on.
 */
export function nextStamp(now, ...known) {
  let at = now;
  for (const stamp of known) {
    const time = Date.parse(stamp ?? '');
    if (Number.isFinite(time) && time >= at && !isFarAhead(stamp, now)) at = time + 1;
  }
  return new Date(at).toISOString();
}

/** Not filled in. The apps write this differently: one leaves a field out, the other writes '' or false. */
const isBlank = (v) =>
  v == null || v === '' || v === false || v === 'false' || (typeof v === 'object' && Object.keys(v).length === 0);

/** A single value or a list of them as the Android app writes it: text, a list with commas. */
const asText = (v) =>
  Array.isArray(v) && v.every((item) => item === null || typeof item !== 'object')
    ? v.filter((item) => item != null).join(',')
    : v !== null && typeof v === 'object' ? null : String(v);

/** Fields the Android app writes out where this app leaves them out, and with what. */
const FIELD_DEFAULTS = { type: 'rich_text' };
/** From versions before `roundingMinutes`; the Android app drops it. */
const OLD_FIELDS = new Set(['roundingEnabled']);

/**
 * Equal as data. The Android app stores a preset's values as text and writes every field out, so
 * settings that only passed through a phone look different. Taking that for a change made there
 * would let it win from a real change made here.
 */
function same(a, b) {
  if (a === b || (isBlank(a) && isBlank(b))) return true;
  if (a == null || b == null) return false;
  const [textA, textB] = [asText(a), asText(b)];
  if (textA !== null && textB !== null) return textA === textB;
  if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((item, i) => same(item, b[i]));
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (key) => OLD_FIELDS.has(key) || same(a[key] ?? FIELD_DEFAULTS[key], b[key] ?? FIELD_DEFAULTS[key])
  );
}

/** Options of a workspace that stand on their own: changed on two devices, both changes stay. */
const SEPARATE_FIELDS = ['name', 'color', 'roundingMinutes', 'descriptionRequired'];

/** The rest of a workspace, without its presets. */
const databasePart = (workspace) =>
  Object.fromEntries(Object.entries(workspace).filter(([key]) => key !== 'presets' && !SEPARATE_FIELDS.includes(key)));

/** True when two payloads hold the same settings, whatever their dates. */
export const sameSettings = (a, b) => same({ ...a, updatedAt: null }, { ...b, updatedAt: null });

/**
 * One set of settings from two that both changed since `base`, the copy they were last in step
 * with (null when unknown). What only one side changed is taken from that side; what both changed
 * from the newer one. Workspaces and presets are compared one by one, so nobody's are lost;
 * something deleted on one side stays deleted, unless the other side changed it meanwhile.
 * The result has no date of its own yet.
 *
 * `sent` is what this device uploaded without getting an answer. Whatever the server still has
 * exactly like that came from here, so it is no change by another device: something changed or
 * deleted here since the upload stays so.
 */
export function mergeSettings(base, local, remote, sent = null) {
  const localIsNewer = (local.updatedAt || '') > (remote.updatedAt || '');

  const value = (b, l, r, s) => {
    if (l === undefined) return r;
    if (r === undefined || same(l, r)) return l;
    if (s !== undefined && same(r, s)) return l;
    if (base && same(l, b)) return r;
    if (base && same(r, b)) return l;
    return localIsNewer ? l : r;
  };

  const list = (b, l, r, s, mergeItem) => {
    const byId = (items) => new Map((items || []).map((item) => [item.id, item]));
    const [inBase, here, there, inSent] = [byId(b), byId(l), byId(r), byId(s)];
    const baseIds = [...inBase.keys()];
    // An added or deleted item is not another order: only what was in the base tells who moved something.
    const moved = (side, from) => !same([...from.keys()].filter((id) => side.has(id)), [...side.keys()].filter((id) => from.has(id)));
    const [movedHere, movedThere] = [moved(here, inBase), moved(there, inBase) && (!s || moved(there, inSent))];
    const order = b && movedHere !== movedThere
      ? [...(movedHere ? here : there).keys()]
      : value(b && baseIds, [...here.keys()], [...there.keys()]);
    return [...new Set([...order, ...here.keys(), ...there.keys()])].flatMap((id) => {
      if (here.has(id) && there.has(id)) return [mergeItem(inBase.get(id), here.get(id), there.get(id), inSent.get(id))];
      const only = here.get(id) ?? there.get(id);
      if (!here.has(id) && inSent.has(id) && same(only, inSent.get(id))) return [];
      return inBase.has(id) && same(only, inBase.get(id)) ? [] : [only];
    });
  };

  const workspace = (b, l, r, s) => {
    // The database, its property names and the extra fields belong together, so they come from one side.
    const result = { ...value(b && databasePart(b), databasePart(l), databasePart(r), s && databasePart(s)) };
    for (const key of SEPARATE_FIELDS) {
      const option = value(b?.[key] ?? null, l[key] ?? null, r[key] ?? null, s && (s[key] ?? null));
      if (option !== null) result[key] = option;
    }
    return { ...result, presets: list(b?.presets, l.presets, r.presets, s?.presets, value) };
  };

  const merged = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    if (key !== 'updatedAt' && key !== 'workspaces') merged[key] = value(base?.[key], local[key], remote[key], sent?.[key]);
  }
  merged.workspaces = list(base?.workspaces, local.workspaces, remote.workspaces, sent?.workspaces, workspace);
  return merged;
}
