import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { SettingsCalendarAuthority } from './settingsCalendarSync';
import {
  finishInterruptedSettingsRead,
  verifySettingsCalendarRead,
} from './verifySettingsCalendarRead';
import {
  createScheduleUpcomingAuthority,
  type ScheduleUpcomingAuthority,
} from './scheduleUpcomingAuthority';
import type { CalendarAccessState, CalendarBridge } from './types';
import {
  emptyCalendarAutoSyncState,
  scheduleUpcomingWindow,
  sameCalendarEvents,
  requestedCalendarAccessState,
  settledCalendarState,
  withheldCalendarState,
  calendarWindowStaleOnReturn,
  type CalendarAutoSyncState,
} from './calendarAutoSyncState';
export { emptyCalendarAutoSyncState } from './calendarAutoSyncState';
export type { CalendarAutoSyncState } from './calendarAutoSyncState';
export class CalendarAutoSyncController {
  private readonly timelineAuthority;
  private snapshot: CalendarAutoSyncState;
  private readonly listeners = new Set<() => void>();
  private started = false;
  private previousAppState = AppState.currentState;
  private eventSubscription: { remove: () => void } | undefined;
  private appStateSubscription: { remove: () => void } | undefined;
  private refreshIntent = 0;
  private phaseRevision = 0;
  private preservation: ReturnType<ScheduleUpcomingAuthority['getSnapshot']> =
    null;
  private accessRequests = 0;
  private settingsAccessPending?: SettingsCalendarAuthority;
  private refreshAgain = false;
  private inFlight: Promise<void> | null = null;
  constructor(private readonly bridge: CalendarBridge) {
    this.timelineAuthority = createScheduleUpcomingAuthority(bridge);
    this.snapshot = {
      ...emptyCalendarAutoSyncState,
      timelineAuthority: this.timelineAuthority,
    };
  }
  readonly getSnapshot = (): CalendarAutoSyncState => this.snapshot;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly start = (): Promise<void> => {
    if (this.started) return Promise.resolve();
    this.started = true;
    this.previousAppState = AppState.currentState;
    this.eventSubscription = this.bridge.addEventStoreListener(() => {
      if (!this.settingsAccessPending) this.refresh();
    });
    this.appStateSubscription = subscribeToAppStateChanges(state => {
      const returnedToForeground =
        (this.previousAppState === 'background' ||
          this.previousAppState === 'inactive') &&
        state === 'active';
      if (state !== this.previousAppState) this.phaseRevision += 1;
      this.previousAppState = state;
      if (state !== 'active') this.timelineAuthority.pauseRead();
      if (this.settingsAccessPending) return; // Settings owns the post-grant read.
      if (returnedToForeground) this.revalidateForeground();
      else if (state === 'active' && this.snapshot.access === null)
        this.enqueueRefresh(this.timelineAuthority.getSnapshot());
    });
    return this.refresh();
  };
  readonly stop = (): void => {
    if (!this.started) return;
    this.started = false;
    this.phaseRevision += 1;
    this.timelineAuthority.invalidate();
    this.eventSubscription?.remove();
    this.appStateSubscription?.remove();
    this.eventSubscription = undefined;
    this.appStateSubscription = undefined;
    this.refreshAgain = false;
  };
  readonly refresh = (): Promise<void> => this.enqueueRefresh(null);
  readonly refreshForSettings = () => this.inFlight ?? this.refresh();
  /** Only genuinely outdated or unsettled views re-read on foreground return. */
  private async revalidateForeground(): Promise<void> {
    if (this.snapshot.access === 'fullAccess' && this.snapshot.updatedAt) {
      if (
        this.inFlight ||
        calendarWindowStaleOnReturn(this.snapshot, this.bridge)
      )
        await this.enqueueRefresh(this.timelineAuthority.getSnapshot());
      else this.timelineAuthority.resumeRead();
      return;
    }
    const readSource = this.bridge.readEventSourceState;
    const phase = this.phaseRevision;
    const intent = this.refreshIntent;
    const current = () =>
      this.started &&
      this.previousAppState === 'active' &&
      this.phaseRevision === phase &&
      this.refreshIntent === intent;
    const source = readSource
      ? await readSource().catch(() => null)
      : undefined;
    if (!current()) return;
    if (source === null) this.withholdCalendar(null);
    else if (source && source.access !== 'fullAccess') {
      if (this.snapshot.access !== source.access)
        this.withholdCalendar(source.access);
    } else await this.enqueueRefresh(this.timelineAuthority.getSnapshot());
  }
  private withholdCalendar(access: CalendarAccessState | null): void {
    this.refreshIntent += 1;
    this.timelineAuthority.invalidate();
    this.update(withheldCalendarState(this.snapshot, access));
  }
  private enqueueRefresh(
    park: ReturnType<ScheduleUpcomingAuthority['getSnapshot']>,
  ): Promise<void> {
    this.preservation = park;
    if (!park) this.timelineAuthority.invalidate();
    const { listUpcomingEvents, listScheduleUpcomingEvents } = this.bridge;
    if (!this.started || (!listUpcomingEvents && !listScheduleUpcomingEvents)) {
      return Promise.resolve();
    }
    this.refreshIntent += 1;
    if (this.inFlight) {
      this.refreshAgain = true;
      return this.inFlight;
    }
    const run = async () => {
      do {
        this.refreshAgain = false;
        const queryIntent = this.refreshIntent;
        const phase = this.phaseRevision;
        const current = () =>
          this.started && queryIntent === this.refreshIntent;
        const settings = this.settingsAccessPending;
        const publish = () =>
          phase === this.phaseRevision && settings?.isCurrent() === true;
        const parkedReceipt = this.preservation;
        const previousEvents = this.snapshot.events;
        this.update({ ...this.snapshot, loading: true, error: false });
        try {
          const window = scheduleUpcomingWindow(new Date());
          const result = await verifySettingsCalendarRead(
            this.bridge,
            window,
            settings && {
              isCurrent: () => current() && publish(),
              ready: settings.ready,
            },
          );
          if (current()) {
            if (settings && !publish())
              return finishInterruptedSettingsRead(
                this.bridge,
                settings,
                this.getSnapshot,
                current,
                next => this.update(next),
              );
            if (!result) return this.withholdCalendar(null);
            this.update(
              settledCalendarState(this.snapshot, result, window.from),
            );
            if (current() && this.accessRequests === 0) {
              const retained =
                result.access === 'fullAccess' &&
                parkedReceipt &&
                parkedReceipt === this.timelineAuthority.getSnapshot() &&
                sameCalendarEvents(previousEvents, result.events);
              if (!retained) this.timelineAuthority.invalidate();
              const foreground = this.previousAppState;
              if (
                phase === this.phaseRevision &&
                foreground !== 'inactive' &&
                foreground !== 'background'
              ) {
                if (retained) this.timelineAuthority.resumeRead();
                else this.timelineAuthority.admit(queryIntent, result);
              }
            }
          }
        } catch {
          if (current()) {
            if (!parkedReceipt) this.timelineAuthority.invalidate();
            this.update({
              ...this.snapshot,
              loading: false,
              error: !parkedReceipt && (!settings || publish()),
            });
          }
        }
      } while (this.refreshAgain && this.started);
    };
    let currentPromise: Promise<void>;
    currentPromise = run().finally(() => {
      if (this.inFlight !== currentPromise) return;
      this.inFlight = null;
      if (this.refreshAgain && this.started) {
        this.refreshAgain = false;
        this.enqueueRefresh(this.preservation);
      }
    });
    this.inFlight = currentPromise;
    return currentPromise;
  }
  readonly requestAccess = async (
    settings?: SettingsCalendarAuthority,
  ): Promise<CalendarAccessState | null> => {
    this.timelineAuthority.invalidate();
    this.refreshIntent += 1;
    if (!this.bridge.requestEventAccess) {
      this.update({ ...this.snapshot, loading: false, error: true });
      return null;
    }
    this.accessRequests += 1;
    if (settings) this.settingsAccessPending = settings;
    try {
      const access = await Promise.resolve()
        .then(() => this.bridge.requestEventAccess!())
        .finally(() => {
          this.accessRequests -= 1;
        });
      if (settings && access === 'notDetermined')
        throw new Error('Calendar authorization did not settle.');
      this.update(requestedCalendarAccessState(this.snapshot, access));
      if (!settings) await this.refresh();
      else if (access === 'fullAccess' && (await settings.ready()))
        await this.refresh();
      return access;
    } catch {
      this.update({ ...this.snapshot, loading: false, error: true });
      return null;
    } finally {
      if (settings) this.settingsAccessPending = undefined;
    }
  };
  private update(next: CalendarAutoSyncState): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
