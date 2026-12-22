/**
 * The start a stop writes. The running entry's start can be changed on another device or in
 * Notion while this device still holds the old one, so it is read again just before stopping.
 * Same rule as the Android app (`StopStart.kt`).
 */

const MINUTE_MS = 60_000;

/**
 * @param {Date} localStart - the start this device holds
 * @param {string|null|undefined} notionStart - the entry's start as Notion has it now
 * @returns {Date} Notion's start when it is a time in another minute than the local one,
 *   otherwise the local start (Notion keeps no seconds, the local one does).
 */
export function startForStop(localStart, notionStart) {
  if (typeof notionStart !== 'string' || !notionStart.includes('T')) return localStart;
  const fromNotion = new Date(notionStart);
  if (isNaN(fromNotion)) return localStart;
  const sameMinute =
    Math.floor(fromNotion.getTime() / MINUTE_MS) === Math.floor(localStart.getTime() / MINUTE_MS);
  return sameMinute ? localStart : fromNotion;
}

/**
 * Whether the entry was already stopped on another device or in Notion: it has an end time and no
 * longer the running status. Stopping it again would replace that end time with now.
 *
 * @param {object|null|undefined} props - the entry's properties as Notion has them now
 * @param {object|null|undefined} propertyMap - which property is which
 */
export function alreadyStopped(props, propertyMap) {
  if (!props?.[propertyMap?.timeEntryDateProp]?.date?.end) return false;
  const status = props[propertyMap.timeEntryStatusProp];
  const name = status?.status?.name ?? status?.select?.name ?? null;
  return !name || name !== propertyMap.timeEntryStatusRunning;
}
