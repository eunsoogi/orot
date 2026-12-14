import { dateDisplayFormatter } from '../i18n/dateDisplay';
import type { MealEntry, MealPhoto, MealSlot } from '@orot/domain';
import { appLocaleTag, t } from '../i18n';

/**
 * Display text for meals. Times are shown in the zone where the meal was eaten, using the
 * offset stored with it, so a meal keeps its local time after travelling or a zone change.
 */
function shifted(instant: string, utcOffsetMinutes: number): Date {
  return new Date(Date.parse(instant) + utcOffsetMinutes * 60_000);
}

/** `2026. 12. 7. (월) 오후 12:34`, the photo overlay and detail format (SPEC 5.3). */
export function formatMealTimestamp(
  instant: string,
  utcOffsetMinutes: number,
): string {
  return dateDisplayFormatter(appLocaleTag(), {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  }).format(shifted(instant, utcOffsetMinutes));
}

/** Use the stored offset, never the current device zone or the meal's edited offset. */
export function formatMealPhotoTime(photo: MealPhoto): string | null {
  if (
    !/(?:Z|[+-]\d{2}:\d{2})$/u.test(photo.capturedAt) ||
    !Number.isFinite(Date.parse(photo.capturedAt)) ||
    !Number.isInteger(photo.utcOffsetMinutes) ||
    Math.abs(photo.utcOffsetMinutes) > 14 * 60 ||
    (photo.timeSource !== 'camera' &&
      photo.timeSource !== 'exif' &&
      photo.timeSource !== 'asset' &&
      photo.timeSource !== 'imported')
  )
    return null;
  const minutes = Math.abs(photo.utcOffsetMinutes);
  const sign = photo.utcOffsetMinutes < 0 ? '-' : '+';
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const part = String(minutes % 60).padStart(2, '0');
  const time = formatMealTimestamp(photo.capturedAt, photo.utcOffsetMinutes);
  return t(
    photo.timeSource === 'imported'
      ? 'diet.detail.photoImportedTime'
      : 'diet.detail.photoCaptureTime',
    { time: `${time} (UTC${sign}${hours}:${part})` },
  );
}

/** `오후 12:34`, for card and spoken summaries. */
export function formatMealClock(
  instant: string,
  utcOffsetMinutes: number,
): string {
  return dateDisplayFormatter(appLocaleTag(), {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  }).format(shifted(instant, utcOffsetMinutes));
}

/**
 * "식사, 12월 7일 오후 6:10": the meal detail title as spoken. The visible title is the same
 * for every meal; the day and the card's spoken clock tell a newly opened meal apart. A meal
 * from a year other than `today`'s (`YYYY-MM-DD`) adds it: "식사, 2025년 12월 7일 오후 6:10".
 */
export function mealDetailTitleLabel(
  meal: Pick<MealEntry, 'occurredAt' | 'utcOffsetMinutes'>,
  today: string,
): string {
  const day = shifted(meal.occurredAt, meal.utcOffsetMinutes);
  const date = dateDisplayFormatter(appLocaleTag(), {
    year:
      String(day.getUTCFullYear()) === today.slice(0, 4)
        ? undefined
        : 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(day);
  return t('diet.detail.titleAccessibility', {
    date,
    time: formatMealClock(meal.occurredAt, meal.utcOffsetMinutes),
  });
}

/** `2026년 12월 7일 (월)` for a local day key `YYYY-MM-DD`. */
export function formatDayHeading(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  return dateDisplayFormatter(appLocaleTag(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function slotLabel(slot: MealSlot): string {
  return t(`diet.slot.${slot}`);
}

/** Party badge text, or null when no party size was entered (nothing is shown then). */
export function partyLabel(partySize: number | null): string | null {
  if (partySize === null) return null;
  return partySize === 1
    ? t('diet.party.alone')
    : t('diet.party.count', { count: partySize });
}

/** `김치찌개 외 1개` for the spoken card summary. */
export function menuSummary(meal: Pick<MealEntry, 'menuItems'>): string | null {
  const [first, ...rest] = meal.menuItems;
  if (!first) return null;
  return rest.length === 0
    ? first.name
    : t('diet.menu.more', { first: first.name, count: rest.length });
}

/** Shifts a local day key by whole days. */
export function addDays(localDate: string, days: number): string {
  const [year, month, day] = localDate.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/** Monday-to-Sunday days of the week containing `localDate`. */
export function weekOf(localDate: string): string[] {
  const [year, month, day] = localDate.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const weekday =
    (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) =>
    addDays(localDate, index - weekday),
  );
}
