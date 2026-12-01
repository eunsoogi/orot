import type {
  DailyReminderDeliveryResult,
  DailyReminderEntry,
} from './dailyReminderDelivery';
import { DailyReportContextRequestSchema } from '@orot/domain';
import type { DailyReportContextRequest } from '@orot/domain';

export interface SavedDailyReminderEntry {
  readonly entry: DailyReminderEntry;
  readonly active: boolean;
}
type DestinationResult = DailyReminderDeliveryResult | 'declined';

/** Serialize durable intent, navigation and dismissal across duplicate delivery and restart. */
export function createDailyReminderDestination(port: {
  read: () => Promise<SavedDailyReminderEntry | null>;
  write: (value: SavedDailyReminderEntry) => Promise<void>;
  open: (
    entry: DailyReminderEntry,
    prepareFresh?: (offer: () => void) => void,
  ) => DestinationResult | Promise<DestinationResult>;
  canOpen?: (entry: DailyReminderEntry) => boolean;
  /** A retained conversation card replaces route-lifetime ownership of the intent. */
  consumeOnOpened?: boolean;
  onConsumed?: () => void;
}) {
  let queue = Promise.resolve();
  const consumed = new Set<string>();
  // Retain authority only for the live native tap this instance actually accepted.
  // Passive restoration after restart has no right to synthesize a request.
  let liveTap: string | null = null;
  const consume = async (entryKey: string) => {
    if (liveTap === entryKey) liveTap = null;
    consumed.add(entryKey);
    // Opening can persist a session binding; never overwrite it with the pre-open copy.
    const latest = await port.read();
    const current = latest?.entry.entryKey === entryKey;
    if (current) await port.write({ ...latest, active: false });
    consumed.delete(entryKey);
    port.onConsumed?.();
    return current && latest.active;
  };
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  return {
    accept: (entry: DailyReminderEntry) =>
      serial(async () => {
        const previous = await port.read();
        if (previous?.entry.entryKey === entry.entryKey && !previous.active)
          return 'opened' as const;
        if (consumed.has(entry.entryKey)) {
          await consume(entry.entryKey);
          return 'opened' as const;
        }
        // Keep a second tap in the native inbox while an earlier report route is active.
        if (port.canOpen && !port.canOpen(entry)) return 'busy' as const;
        // Save before navigation: a crash before inbox acknowledgement can restore this intent.
        if (previous?.entry.entryKey !== entry.entryKey) {
          await port.write({ entry, active: true });
          liveTap = entry.entryKey;
        }
        let publish: (() => void) | undefined;
        const prepareFresh = (offer: () => void) => {
          publish = offer;
        };
        const openedEntry =
          previous?.entry.entryKey === entry.entryKey ? previous.entry : entry;
        const result =
          liveTap === entry.entryKey && port.consumeOnOpened
            ? await port.open(openedEntry, prepareFresh)
            : await port.open(openedEntry);
        if (
          result !== 'busy' &&
          result !== 'deferred' &&
          liveTap === entry.entryKey
        )
          liveTap = null;
        if (result === 'opened' && port.consumeOnOpened) {
          // At most once: a restart after consumption never synthesizes an offer.
          if (await consume(entry.entryKey)) publish?.();
        } else if (result === 'declined') {
          await port.write({
            entry:
              previous?.entry.entryKey === entry.entryKey
                ? previous.entry
                : entry,
            active: false,
          });
          return 'opened' as const;
        }
        return result;
      }),
    restore: () =>
      serial(async () => {
        const previous = await port.read();
        if (!previous?.active) return 'opened' as const;
        if (consumed.has(previous.entry.entryKey)) {
          await consume(previous.entry.entryKey);
          return 'opened' as const;
        }
        const decision = await port.open(previous.entry);
        if (decision === 'opened' && port.consumeOnOpened) {
          await consume(previous.entry.entryKey);
        } else if (decision === 'declined') {
          await port.write({ ...previous, active: false });
          return decision;
        }
        return decision;
      }),
    dismiss: (entryKey: string) =>
      serial(async () => {
        const previous = await port.read();
        if (previous?.active && previous.entry.entryKey === entryKey) {
          if (liveTap === entryKey) liveTap = null;
          await port.write({ ...previous, active: false });
        }
      }),
    select: (entryKey: string, request: DailyReportContextRequest) =>
      serial(async () => {
        const previous = await port.read();
        if (!previous?.active || previous.entry.entryKey !== entryKey)
          throw new Error('Daily reminder is no longer active');
        const entry = {
          ...previous.entry,
          selectedRequest: DailyReportContextRequestSchema.parse(request),
        };
        await port.write({ entry, active: true });
        return entry;
      }),
    alreadyHandled: (entry: DailyReminderEntry) =>
      serial(async () => {
        const previous = await port.read();
        return previous?.entry.entryKey === entry.entryKey && !previous.active;
      }),
  };
}
