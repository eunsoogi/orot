import { calendarDateKey, type CalendarGridDay } from './calendarMonth';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const ORIGIN = Date.UTC(1601, 0, 1);
const FIRST_SUNDAY = ORIGIN - new Date(ORIGIN).getUTCDay() * DAY;
export const SCHEDULE_WEEK_COUNT = Math.floor(
  (Date.UTC(10000, 0, 1) - FIRST_SUNDAY) / WEEK,
);

function monthOrdinal(ms: number) {
  const date = new Date(ms);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

const BASE_MONTH = monthOrdinal(FIRST_SUNDAY - DAY);

function keyAt(ms: number) {
  const date = new Date(ms);
  return calendarDateKey(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
}

function dateOfWeek(index: number) {
  return FIRST_SUNDAY + index * WEEK;
}

export function scheduleWeekIndex(dateKey: string) {
  const index = Math.floor(
    (Date.parse(dateKey + 'T00:00:00Z') - FIRST_SUNDAY) / WEEK,
  );
  return Math.min(SCHEDULE_WEEK_COUNT - 1, Math.max(0, index));
}

export function scheduleWeekDays(index: number): readonly CalendarGridDay[] {
  return Array.from({ length: 7 }, (_, day) => {
    const dateKey = keyAt(dateOfWeek(index) + day * DAY);
    return {
      dateKey,
      dayNumber: Number(dateKey.slice(-2)),
      belongsToMonth: true,
    };
  });
}

export function scheduleWeekMonth(index: number) {
  const start = dateOfWeek(index);
  const monthBefore = monthOrdinal(start - DAY);
  const endingMonth = monthOrdinal(start + 6 * DAY);
  if (endingMonth === monthBefore) return null;
  const year = Math.floor(endingMonth / 12);
  return { year, month: endingMonth - year * 12 };
}

export function scheduleVisibleWeekMonth(index: number) {
  const date = new Date(dateOfWeek(index) + 3 * DAY);
  return (
    scheduleWeekMonth(index) ?? {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth(),
    }
  );
}

export function scheduleWeekHeight(density: number, fontScale: number) {
  // Use the same fixed row height for Yoga and virtualization. Leave room for
  // the full date target, event bar and overflow, without scaling the text.
  // Preserve fractional geometry: integer rounding would jump by one point
  // for every preceding virtualized week from a sub-point finger movement.
  return 92 + density * 14 + Math.max(0, fontScale - 1) * 34;
}

export function scheduleWeekOffset(
  index: number,
  height: number,
  title: number,
) {
  // Only month starts add a caption. Count them arithmetically without
  // allocating placeholder rows or walking from the first supported week.
  const captions = monthOrdinal(dateOfWeek(index) - DAY) - BASE_MONTH;
  return index * height + captions * title;
}

export function scheduleWeekAtOffset(
  offset: number,
  height: number,
  title: number,
) {
  let lo = 0;
  let hi = SCHEDULE_WEEK_COUNT;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (scheduleWeekOffset(mid, height, title) <= offset) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function schedulePinchAnchor(
  offset: number,
  height: number,
  title: number,
) {
  const index = scheduleWeekAtOffset(offset, height, title);
  const weekTop = scheduleWeekOffset(index, height, title);
  const caption = scheduleWeekMonth(index) ? title : 0;
  const inside = Math.max(0, offset - weekTop);
  return {
    index,
    fixed: Math.min(inside, caption),
    fraction: Math.max(0, inside - caption) / height,
  };
}

export function schedulePinchOffset(
  anchor: ReturnType<typeof schedulePinchAnchor>,
  densityHeight: number,
  caption: number,
  midpoint: number,
) {
  return Math.max(
    0,
    scheduleWeekOffset(anchor.index, densityHeight, caption) +
      anchor.fixed +
      anchor.fraction * densityHeight -
      midpoint,
  );
}

/** Calendar days follow the phone's local date, independently of UTC grid arithmetic. */
export function scheduleTodayKey() {
  const now = new Date();
  return calendarDateKey(now.getFullYear(), now.getMonth(), now.getDate());
}
