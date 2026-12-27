import {
  calendarDateKeyFromFormattedParts,
  createDailyReportIdentity,
} from '@orot/domain';
import type { DailyReportContextRequest } from '@orot/domain';
import { civilTimeFormatter, deviceTimeZone } from '../i18n/civilTime';

/** The delivery instant does not establish the timezone at delivery. */
export interface DailyReminderEntry {
  readonly kind: 'daily_report';
  readonly entryKey: string;
  readonly deliveredAt: string;
  readonly observedTimeZone: string;
  readonly dateInObservedTimeZone: string;
  readonly deliveryTimeZone: 'unknown';
  /** An explicit later selection does not rewrite the notification's observed delivery date. */
  readonly selectedRequest?: DailyReportContextRequest;
  /** Protected session lease bound before the first retained card write. */
  readonly conversationOwner?: {
    readonly id: string;
    readonly version: number;
    readonly createdAt: string;
  };
}

/**
 * The destination must reject an unresolvable date and deduplicate entryKey across
 * restarts: navigation and acknowledgement are not atomic. An observed timezone
 * is evidence for display, not proof of the timezone when delivery occurred.
 */
export type DailyReminderDeliveryResult =
  'opened' | 'busy' | 'deferred' | 'unavailable';
export type DailyReminderConsumer = (
  entry: DailyReminderEntry,
) => DailyReminderDeliveryResult | Promise<DailyReminderDeliveryResult>;
let consumer: DailyReminderConsumer | undefined;

/** Register only while the destination can synchronously accept an entry. */
export function registerDailyReminderConsumer(
  next: DailyReminderConsumer,
): () => void {
  consumer = next;
  return () => {
    if (consumer === next) consumer = undefined;
  };
}

export function parseDailyReminderEntry(
  value: unknown,
  observedTimeZone?: string,
): DailyReminderEntry | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Record<string, unknown>;
  if (
    data.kind !== 'daily_report' ||
    typeof data.deliveryTimestamp !== 'string' ||
    !/^\d+(\.\d+)?$/.test(data.deliveryTimestamp)
  )
    return null;
  const instant = new Date(Number(data.deliveryTimestamp) * 1000);
  if (!Number.isFinite(instant.getTime()) || instant.getTime() > Date.now())
    return null;
  try {
    const zone = observedTimeZone ?? deviceTimeZone();
    const parts = civilTimeFormatter('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
    const part = (type: string) =>
      parts.find(item => item.type === type)!.value;
    const identity = createDailyReportIdentity(
      calendarDateKeyFromFormattedParts(
        part('year'),
        part('month'),
        part('day'),
      ),
      zone,
    );
    return {
      kind: 'daily_report',
      entryKey: `daily-reminder:${data.deliveryTimestamp}`,
      deliveredAt: instant.toISOString(),
      observedTimeZone: identity.timeZone,
      dateInObservedTimeZone: identity.localDate,
      deliveryTimeZone: 'unknown',
    };
  } catch {
    return null;
  }
}

/** Retain a tap while navigation is busy; a missing consumer is not success. */
export function createDailyReminderDelivery(port: {
  consume(): Promise<unknown>;
  acknowledge(timestamp: string): Promise<void>;
  confirm(): Promise<'approved' | 'declined' | 'busy'>;
  onBusy(): void;
  onOpened?(): void;
  unavailable(): void;
  alreadyHandled?(entry: DailyReminderEntry): Promise<boolean>;
}) {
  let lastOpened: string | null = null;
  let queue = Promise.resolve();
  return () => {
    const next = queue.then(async () => {
      while (true) {
        const raw = await port.consume();
        if (raw === null) return true;
        const timestamp = (raw as { deliveryTimestamp?: unknown })
          ?.deliveryTimestamp;
        if (typeof timestamp !== 'string') {
          port.unavailable();
          return true;
        }
        const parsed = parseDailyReminderEntry(raw);
        if (!parsed) {
          port.unavailable();
          await port.acknowledge(timestamp);
          continue;
        }
        if (parsed.entryKey !== lastOpened) {
          try {
            if (port.alreadyHandled && (await port.alreadyHandled(parsed))) {
              lastOpened = parsed.entryKey;
              await port.acknowledge(timestamp);
              continue;
            }
          } catch {
            // Protected storage failures wait for a lifecycle wake.
            return false;
          }
          const destination = consumer;
          if (!destination) {
            port.unavailable();
          } else {
            const decision = await port.confirm();
            if (decision === 'busy') return false;
            if (decision === 'approved') {
              // A leave prompt can outlive the registered destination.
              let result: DailyReminderDeliveryResult;
              try {
                result =
                  consumer === destination
                    ? await destination(parsed)
                    : 'unavailable';
              } catch {
                result = 'deferred';
              }
              if (result === 'busy') {
                port.onBusy();
                return false;
              }
              if (result === 'deferred') return false;
              if (result === 'unavailable') port.unavailable();
              else {
                lastOpened = parsed.entryKey;
                port.onOpened?.();
              }
            }
          }
        }
        await port.acknowledge(timestamp);
      }
    });
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}
