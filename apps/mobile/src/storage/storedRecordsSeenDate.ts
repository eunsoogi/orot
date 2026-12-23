import { deviceLocalDateKey, normalizedCalendarDateKey } from '@orot/domain';
import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';

/* The last local calendar date on which a read returned stored records.
 * iOS currently keeps Keychain items when the app container is lost, so the
 * stored-records screen can say when records were last here. That survival is
 * observed, not guaranteed: a missing value is normal. The date is display
 * only and must never decide startup, keys, restore or a fresh start. Every
 * failure here stays here: callers get no error and nothing is reported. */
const SERVICE = 'com.orot.mobile.stored-records-seen-date.v1';
const ACCOUNT = 'date';
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** The date already handled in this app run, so later reads that day never
 * reach the Keychain. A failed attempt also counts until the next day. */
let handledDate: string | undefined;
/** Changes when the date is removed; a read that began before it is stale. */
let generation = 0;
let deletions = 0;
/** Item writes and removals in call order. Never rejects. */
let pending: Promise<void> = Promise.resolve();

const today = (now = new Date()) => deviceLocalDateKey(now, { padYear: true });

async function storedDateKey(): Promise<string | undefined> {
  const item = await getGenericPassword({ service: SERVICE });
  return item !== false && item.username === ACCOUNT
    ? item.password
    : undefined;
}

function enqueue(work: () => Promise<unknown>): Promise<void> {
  pending = pending.then(work).then(
    () => undefined,
    () => undefined,
  );
  return pending;
}

/** Call before an authorized read of the open database, then call the result
 * with whether that read returned a stored record. It never waits for the
 * Keychain, and a read that overlaps a removal writes nothing. */
export function observeStoredRecordsRead(): (returnedRecord: boolean) => void {
  const started = generation;
  const current = () => deletions === 0 && generation === started;
  return returnedRecord => {
    if (!returnedRecord || !current()) return;
    const date = today();
    if (date === handledDate) return;
    handledDate = date;
    enqueue(async () => {
      if (!current() || (await storedDateKey()) === date || !current()) return;
      // Omit `cloudSync`: the native module treats any value, even false, as
      // a request to synchronize the item.
      await setGenericPassword(ACCOUNT, date, {
        service: SERVICE,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }).catch(() => undefined);
  };
}

/** Removes the date after any write already under way. Never rejects. */
export function forgetStoredRecordsSeenDate(): Promise<void> {
  generation++;
  handledDate = undefined;
  return enqueue(() => resetGenericPassword({ service: SERVICE }));
}

/** Removes the date before `work` deletes every record. Reads that began
 * before or during it write nothing, so no date outlives the deleted records;
 * if records remain, the next read that returns one writes it again. */
export async function withStoredRecordsSeenDateRemoved<T>(
  work: () => Promise<T>,
): Promise<T> {
  deletions++;
  try {
    await forgetStoredRecordsSeenDate();
    return await work();
  } finally {
    generation++;
    deletions--;
  }
}

/** The stored date at local midnight, for display only. Nothing is returned
 * for a missing, unreadable, malformed or future date. */
export async function readStoredRecordsSeenDate(): Promise<Date | undefined> {
  await pending;
  const key = await storedDateKey().catch(() => undefined);
  const match = key === undefined ? null : DATE_KEY.exec(key);
  if (!key || !match) return undefined;
  const [year, month, day] = [match[1], match[2], match[3]].map(Number);
  if (normalizedCalendarDateKey(year!, month! - 1, day!) !== key)
    return undefined;
  return key <= today() ? new Date(year!, month! - 1, day!) : undefined;
}
