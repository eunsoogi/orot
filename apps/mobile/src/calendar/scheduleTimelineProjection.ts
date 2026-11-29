import { t } from '../i18n';
import { calendarDayAccessibilityLabel } from './CalendarMonthCells';
import { formatCalendarDate } from './calendarMonth';
import type { CalendarMonthDisplayEvent } from './calendarMonthEvents';
import { calendarEventsEqual } from './calendarSnapshot';
import { formatCalendarEventRange } from './dateTime';
import { SCHEDULE_WEEK_COUNT, scheduleWeekDays } from './scheduleWeekLayout';
import type { CalendarEvent } from './types';
import type { SourceReady } from './useScheduleTimelineNativeSource';

export const SCHEDULE_TIMELINE_MAX_RADIUS = 8;
type DisplayItem = CalendarMonthDisplayEvent & {
  startDay: string;
  endDay: string;
};
type Preview = {
  token: string;
  title: string;
  label: string;
  selected: boolean;
  saved: boolean;
};
export type ScheduleTimelineIntent = {
  revision: number;
  date: string;
  token?: string;
};

type Viewport = { sessionRevision: number; week: number; density: number };

/** A producer retires this exact lease synchronously on EventKit change, protection
 * loss or route detachment. Only a positively fresh source becomes a new lease. */
export interface ScheduleTimelineSourceLease {
  readonly current: () => boolean;
  readonly subscribe: (notify: () => void) => () => void;
}

export interface ScheduleTimelineHostProps {
  readonly presentation: string;
  readonly sessionRevision: number;
  readonly initialWeek: number;
  readonly active: boolean;
  readonly headerInset: number;
  readonly bottomInset: number;
  readonly trailingGutter: number;
  readonly onSourceReady: (intent: SourceReady) => void;
  readonly onViewportSettled: (intent: Viewport) => void;
  readonly onInteractionStarted: (intent: { sessionRevision: number }) => void;
  readonly onDayPress: (intent: Omit<ScheduleTimelineIntent, 'token'>) => void;
  readonly onEventPress: (intent: Required<ScheduleTimelineIntent>) => void;
  readonly onOverflowPress: (
    intent: Omit<ScheduleTimelineIntent, 'token'>,
  ) => void;
}

export interface ScheduleTimelineInput {
  readonly revision: number;
  readonly initialWeek: number;
  readonly visibleWeek: number;
  readonly sourceReceipts?: readonly string[];
  readonly coveredWeeks?: readonly [first: number, last: number];
  readonly focusedDate: string;
  readonly todayDate: string;
  readonly items: readonly DisplayItem[];
  readonly selectedEvent: CalendarEvent | null;
  readonly captions: {
    readonly weekHeightBase: number;
    readonly captionHeight: number;
    readonly initialDensity: number;
    readonly rtl: boolean;
  };
}

export function scheduleTimelineWeekValid(index: number) {
  return Number.isInteger(index) && index >= 0 && index < SCHEDULE_WEEK_COUNT;
}
function displayText(value: string) {
  // Bound platform payload lengths, not the exact row identity or detail content.
  return Array.from(value).slice(0, 160).join('');
}

export function projectScheduleTimeline(input: ScheduleTimelineInput) {
  if (
    !scheduleTimelineWeekValid(input.visibleWeek) ||
    !scheduleTimelineWeekValid(input.initialWeek) ||
    !Number.isInteger(input.revision) ||
    input.revision < 1 ||
    input.revision > 2147483647
  )
    return null;
  const owned = new Map<
    string,
    {
      items: readonly DisplayItem[];
      previews: Map<string, DisplayItem>;
      overflow: boolean;
    }
  >();
  const selected = (item: DisplayItem) =>
    input.selectedEvent
      ? calendarEventsEqual(input.selectedEvent, item.event)
      : item.isNextVisit;
  const first = Math.max(0, input.visibleWeek - SCHEDULE_TIMELINE_MAX_RADIUS);
  const last = Math.min(
    SCHEDULE_WEEK_COUNT - 1,
    input.visibleWeek + SCHEDULE_TIMELINE_MAX_RADIUS,
  );
  const [start, end] = input.coveredWeeks ?? [first, last];
  if (
    !scheduleTimelineWeekValid(start) ||
    !scheduleTimelineWeekValid(end) ||
    start < first ||
    end > last ||
    start > input.visibleWeek ||
    end < input.visibleWeek
  )
    return null;
  const dates = [];
  for (let i = start; i <= end; i += 1) dates.push(...scheduleWeekDays(i));
  const days = dates.map(({ dateKey: date }) => {
    const items = input.items.filter(
      item => item.startDay <= date && item.endDay >= date,
    );
    const featured = items.find(selected);
    const two =
      featured && items.indexOf(featured) >= 2
        ? [featured, ...items.filter(item => item !== featured)].slice(0, 2)
        : items.slice(0, 2);
    const previews = new Map<string, DisplayItem>();
    const events = two.map((item, i): Preview => {
      const token = String(i + 1);
      previews.set(token, item);
      const title =
        item.event.calendarEventSnapshot.title || t('calendar.eventNoTitle');
      return {
        token,
        title: displayText(title),
        label: displayText(
          [
            title,
            formatCalendarEventRange(item.event),
            ...(item.isNextVisit ? [t('calendar.nextVisit')] : []),
          ].join(', '),
        ),
        selected: selected(item),
        saved: item.isNextVisit,
      };
    });
    const overflowLabel = (count: number) =>
      count > 0
        ? displayText(
            [
              formatCalendarDate(date),
              t('calendar.additionalEvents', { count }),
            ].join(', '),
          )
        : '';
    const overflowCount = items.length - two.length;
    const today = date === input.todayDate;
    owned.set(date, { items, previews, overflow: items.length > 1 });
    return {
      date,
      today,
      events,
      overflowCount,
      label: displayText(calendarDayAccessibilityLabel(date, items, today)),
      overflowLabel: overflowLabel(overflowCount),
      singleOverflowLabel: overflowLabel(
        items.length - Math.min(1, two.length),
      ),
    };
  });
  const presentation = {
    revision: input.revision,
    sourceReceipts: input.sourceReceipts,
    initialWeek: input.initialWeek,
    focusedDate: input.focusedDate,
    todayDate: input.todayDate,
    ...input.captions,
    days,
  };
  return {
    presentation,
    admit(kind: 'day' | 'event' | 'overflow', intent: ScheduleTimelineIntent) {
      if (intent.revision !== presentation.revision) return null;
      const day = owned.get(intent.date);
      if (!day || (kind !== 'event' && intent.token !== undefined)) return null;
      if (kind === 'overflow' && !day.overflow) return null;
      const item =
        kind === 'event' && intent.token !== undefined
          ? day.previews.get(intent.token)
          : undefined;
      if (kind === 'event' && !item) return null;
      return { date: intent.date, items: day.items, item };
    },
  };
}

export type ScheduleTimelineProjection = NonNullable<
  ReturnType<typeof projectScheduleTimeline>
>;
/** Only requests captured by this still-mounted exact committed projection may open a sheet. */
export function createScheduleTimelineAdmission() {
  let current: ScheduleTimelineProjection | null = null;
  let lastRevision = 0;
  let retiredThrough = 0;
  return {
    commit(value: ScheduleTimelineProjection) {
      if (value === current) return;
      if (
        value.presentation.revision < lastRevision ||
        value.presentation.revision <= retiredThrough
      )
        return;
      lastRevision = value.presentation.revision;
      current = value;
    },
    retire: () => {
      retiredThrough = lastRevision;
      current = null;
    },
    detach: (source: ScheduleTimelineProjection) => {
      if (current === source) current = null;
    },
    isCurrent: (source: ScheduleTimelineProjection, revision: number) =>
      current === source && source.presentation.revision === revision,
    accept: (
      source: ScheduleTimelineProjection,
      kind: 'day' | 'event' | 'overflow',
      intent: ScheduleTimelineIntent,
    ) => (current === source ? source.admit(kind, intent) : null),
  };
}

export type TimelineSheet = {
  source: ScheduleTimelineProjection;
  opened: NonNullable<ReturnType<ScheduleTimelineProjection['admit']>>;
  rowKey?: string;
};
