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
  const pendingConsumption = new Map<string, (() => void) | undefined>();
  // Retain authority only for the live native tap this instance actually accepted.
  // Passive restoration after restart has no right to synthesize a request.
  let liveTap: string | null = null;
  const consume = async (entryKey: string, offer?: () => void) => {
    if (liveTap === entryKey) liveTap = null;
    // Keep the original owner-bound offer until this process can commit consumption.
    if (!pendingConsumption.has(entryKey))
      pendingConsumption.set(entryKey, offer);
    // Opening can persist a session binding; never overwrite it with the pre-open copy.
    const latest = await port.read();
    const current = latest?.entry.entryKey === entryKey;
    if (current) await port.write({ ...latest, active: false });
    const continuation = pendingConsumption.get(entryKey);
    pendingConsumption.delete(entryKey);
    port.onConsumed?.();
    if (current && latest.active && !latest.entry.selectedRequest)
      continuation?.();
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
        if (previous?.entry.entryKey === entry.entryKey && !previous.active) {
          pendingConsumption.delete(entry.entryKey);
          return 'opened' as const;
        }
        if (pendingConsumption.has(entry.entryKey)) {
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
          await consume(entry.entryKey, publish);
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
        if (pendingConsumption.has(previous.entry.entryKey)) {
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
          // Explicit dismissal retires automation even if its write also has to retry.
          if (pendingConsumption.has(entryKey))
            pendingConsumption.set(entryKey, undefined);
          await port.write({ ...previous, active: false });
          pendingConsumption.delete(entryKey);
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
