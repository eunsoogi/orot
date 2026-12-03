import { AppState } from 'react-native';
import { calendarEventsEqual } from './calendarSnapshot';
import {
  createScheduleUpcomingAuthority,
  type ScheduleUpcomingAuthority,
} from './scheduleUpcomingAuthority';
import type {
  CalendarAccessState,
  CalendarBridge,
  CalendarEvent,
  CalendarQueryCoverage,
  CalendarSourceState,
} from './types';

export interface CalendarAutoSyncState {
  readonly access: CalendarAccessState | null;
  readonly events: readonly CalendarEvent[];
  readonly query: CalendarQueryCoverage | null;
  readonly loading: boolean;
  readonly error: boolean;
  readonly updatedAt: string | null;
  readonly timelineAuthority?: ScheduleUpcomingAuthority;
}

export const emptyCalendarAutoSyncState: CalendarAutoSyncState = {
  access: null,
  events: [],
  query: null,
  loading: false,
  error: false,
  updatedAt: null,
};

/** Full local days include the anniversary even when returning later today. */
function scheduleUpcomingWindow(now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const anniversary = Math.min(day, new Date(year + 1, month + 1, 0).getDate());
  return {
    from: new Date(year, month, day).toISOString(),
    to: new Date(year + 1, month, anniversary + 1).toISOString(),
  };
}

/**
 * Owns passive EventKit refreshes; it never requests permission or invokes an AI provider.
 * Settings and explicit classification actions remain the only permission request paths.
 */
export class CalendarAutoSyncController {
  private readonly timelineAuthority: ReturnType<
    typeof createScheduleUpcomingAuthority
  >;
  private snapshot: CalendarAutoSyncState;
  private readonly listeners = new Set<() => void>();
  private started = false;
  private previousAppState: string | null | undefined = AppState.currentState;
  private eventSubscription: { remove: () => void } | undefined;
  private appStateSubscription: { remove: () => void } | undefined;
  private refreshIntent = 0;
  private phaseRevision = 0;
  private settledSource: CalendarSourceState | undefined;
  private preservation: ReturnType<ScheduleUpcomingAuthority['getSnapshot']> =
    null;
  private accessRequests = 0;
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

  /** Starts launch sync and lifecycle observers once; repeated starts preserve one owner. */
  readonly start = (): Promise<void> => {
    if (this.started) return Promise.resolve();
    this.started = true;
    this.previousAppState = AppState.currentState;
    this.eventSubscription = this.bridge.addEventStoreListener(() => {
      this.refresh();
    });
    this.appStateSubscription = AppState.addEventListener('change', state => {
      const returnedToForeground =
        (this.previousAppState === 'background' ||
          this.previousAppState === 'inactive') &&
        state === 'active';
      if (state !== this.previousAppState) this.phaseRevision += 1;
      this.previousAppState = state;
      if (returnedToForeground) {
        this.revalidateForeground();
      } else if (state === 'active' && this.snapshot.access === null) {
        this.enqueueRefresh(this.timelineAuthority.getSnapshot());
      }
    });
    return this.refresh();
  };

  readonly stop = (): void => {
    if (!this.started) return;
    this.started = false;
    this.phaseRevision += 1;
    this.settledSource = undefined;
    this.timelineAuthority.invalidate();
    this.eventSubscription?.remove();
    this.appStateSubscription?.remove();
    this.eventSubscription = undefined;
    this.appStateSubscription = undefined;
    this.refreshAgain = false;
  };

  /**
   * Serializes event-change and foreground reads, discarding a snapshot when a newer trigger arrived.
   */
  readonly refresh = (): Promise<void> => this.enqueueRefresh(null);

  /**
   * A return checks permission and change identity separately from event data.
   * A newer refresh, permission prompt, or lifecycle transition wins over this probe.
   */
  private async revalidateForeground(): Promise<void> {
    const readSource = this.bridge.readEventSourceState;
    const settled = this.settledSource;
    if (!readSource) {
      await this.enqueueRefresh(this.timelineAuthority.getSnapshot());
      return;
    }
    const phase = this.phaseRevision;
    const intent = this.refreshIntent;
    const current = () =>
      this.started &&
      this.previousAppState === 'active' &&
      this.phaseRevision === phase &&
      this.refreshIntent === intent;
    let source: CalendarSourceState;
    try {
      source = await readSource();
    } catch {
      if (current()) this.withholdCalendar(null);
      return;
    }
    if (!current()) return;
    if (source.access !== 'fullAccess') {
      if (this.snapshot.access !== source.access)
        this.withholdCalendar(source.access);
      return;
    }
    const query = this.snapshot.query;
    const scheduleWindow = scheduleUpcomingWindow(new Date());
    const queryWindowChanged = this.bridge.listScheduleUpcomingEvents
      ? !query ||
        Date.parse(query.fromInclusive) !== Date.parse(scheduleWindow.from) ||
        Date.parse(query.toExclusive) !== Date.parse(scheduleWindow.to)
      : query !== null &&
        new Date(query.fromInclusive).toDateString() !==
          new Date(scheduleWindow.from).toDateString();
    if (
      settled?.access !== 'fullAccess' ||
      settled.generation !== source.generation ||
      queryWindowChanged ||
      this.snapshot.error ||
      !this.timelineAuthority.getSnapshot()
    )
      await this.enqueueRefresh(this.timelineAuthority.getSnapshot());
  }

  private withholdCalendar(access: CalendarAccessState | null): void {
    this.settledSource = undefined;
    this.refreshIntent += 1;
    this.timelineAuthority.invalidate();
    this.update({
      ...this.snapshot,
      access,
      events: [],
      query: null,
      loading: false,
      error: access === null,
    });
  }

  private enqueueRefresh(
    park: ReturnType<ScheduleUpcomingAuthority['getSnapshot']>,
  ): Promise<void> {
    this.preservation = park;
    if (!park) this.timelineAuthority.invalidate();
    const listUpcomingEvents = this.bridge.listUpcomingEvents;
    const listScheduleUpcomingEvents = this.bridge.listScheduleUpcomingEvents;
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
        const parkedReceipt = this.preservation;
        const previousEvents = this.snapshot.events;
        this.update({ ...this.snapshot, loading: true, error: false });
        try {
          const window = scheduleUpcomingWindow(new Date());
          const result = listScheduleUpcomingEvents
            ? await listScheduleUpcomingEvents(window.from, window.to)
            : await listUpcomingEvents!();
          // A later trigger makes this response stale; its queued read will publish the current view.
          if (this.started && queryIntent === this.refreshIntent) {
            this.settledSource = result.sourceState;
            this.update({
              ...this.snapshot,
              access: result.access,
              events: result.access === 'fullAccess' ? result.events : [],
              query:
                result.access === 'fullAccess' ? (result.query ?? null) : null,
              loading: false,
              error: false,
              updatedAt: new Date().toISOString(),
            });
            if (
              this.started &&
              queryIntent === this.refreshIntent &&
              this.accessRequests === 0
            ) {
              const retained =
                result.access === 'fullAccess' &&
                parkedReceipt &&
                parkedReceipt === this.timelineAuthority.getSnapshot() &&
                previousEvents.length === result.events.length &&
                previousEvents.every((event, index) =>
                  calendarEventsEqual(event, result.events[index]),
                );
              if (!retained) {
                this.timelineAuthority.invalidate();
                if (this.previousAppState === 'active')
                  this.timelineAuthority.admit(queryIntent, result);
              }
            }
          }
        } catch {
          if (this.started && queryIntent === this.refreshIntent) {
            this.timelineAuthority.invalidate();
            this.update({ ...this.snapshot, loading: false, error: true });
          }
        }
      } while (this.refreshAgain && this.started);
    };

    let currentPromise: Promise<void>;
    currentPromise = run().finally(() => {
      if (this.inFlight !== currentPromise) return;
      this.inFlight = null;
      // A trigger can arrive after the loop condition but before this promise settles.
      if (this.refreshAgain && this.started) {
        this.refreshAgain = false;
        this.enqueueRefresh(this.preservation);
      }
    });
    this.inFlight = currentPromise;
    return currentPromise;
  }

  /** Requests access only in response to a Settings action, then reads after the system reply. */
  readonly requestAccess = async (): Promise<CalendarAccessState | null> => {
    this.timelineAuthority.invalidate();
    this.refreshIntent += 1;
    if (!this.bridge.requestEventAccess) {
      this.update({ ...this.snapshot, loading: false, error: true });
      return null;
    }
    this.accessRequests += 1;
    try {
      const access = await Promise.resolve()
        .then(() => this.bridge.requestEventAccess!())
        .finally(() => {
          this.accessRequests -= 1;
        });
      this.update({
        ...this.snapshot,
        access,
        events: access === 'fullAccess' ? this.snapshot.events : [],
        query: access === 'fullAccess' ? this.snapshot.query : null,
        error: false,
      });
      await this.refresh();
      return access;
    } catch {
      this.update({ ...this.snapshot, loading: false, error: true });
      return null;
    }
  };

  private update(next: CalendarAutoSyncState): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
