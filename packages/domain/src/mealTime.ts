import type { MealEntry, MealPhotoTimeSource, MealSlot } from './meals';

/**
 * Meal time rules. A meal keeps the UTC instant and the UTC offset that was in
 * effect where it was eaten; its local day and slot are computed from those two
 * values, so a lunch eaten abroad at 12:30 still reads 12:30 lunch at home.
 */

/** Photo times more than five minutes ahead of now are treated as unreadable. */
export const MEAL_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const LOCAL_EXIF_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

function localParts(instant: string, utcOffsetMinutes: number) {
  const shifted = new Date(Date.parse(instant) + utcOffsetMinutes * 60_000);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** The calendar day (YYYY-MM-DD) where the meal was eaten. */
export function mealLocalDate(occurredAt: string, utcOffsetMinutes: number): string {
  return localParts(occurredAt, utcOffsetMinutes).date;
}

/**
 * Automatic slot from local wall-clock time: breakfast 05:00-10:59,
 * lunch 11:00-15:59, snack 16:00-17:59, dinner 18:00-21:59, late night 22:00-04:59.
 */
export function mealSlotForLocalTime(occurredAt: string, utcOffsetMinutes: number): MealSlot {
  const { minutes } = localParts(occurredAt, utcOffsetMinutes);
  if (minutes >= 5 * 60 && minutes < 11 * 60) return 'breakfast';
  if (minutes >= 11 * 60 && minutes < 16 * 60) return 'lunch';
  if (minutes >= 16 * 60 && minutes < 18 * 60) return 'snack';
  if (minutes >= 18 * 60 && minutes < 22 * 60) return 'dinner';
  return 'lateNight';
}

/** Time evidence gathered for one photo, before the priority rule is applied. */
export interface MealPhotoTimeEvidence {
  /** The instant the in-app camera captured the photo. */
  readonly cameraAt?: string | null;
  /** EXIF DateTimeOriginal as local wall time, with OffsetTimeOriginal when present. */
  readonly exif?: { readonly localTime: string; readonly offsetMinutes: number | null } | null;
  /** Photo library creation instant; only photos found by day classification have one. */
  readonly assetAt?: string | null;
  /** When the photo was added to Orot; the fallback when nothing else is readable. */
  readonly importedAt: string;
  /** The device offset at registration, used when the photo carries no zone. */
  readonly deviceOffsetMinutes: number;
  readonly now: string;
}

export interface ResolvedMealPhotoTime {
  readonly capturedAt: string;
  readonly utcOffsetMinutes: number;
  readonly timeSource: MealPhotoTimeSource;
}

function plausible(instant: number, now: string) {
  return Number.isFinite(instant) && instant <= Date.parse(now) + MEAL_FUTURE_TOLERANCE_MS;
}

function exifInstant(localTime: string, offsetMinutes: number): number {
  const match = LOCAL_EXIF_TIME.exec(localTime);
  if (!match) return Number.NaN;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utc);
  // Reject impossible calendar values such as 2026-02-31 instead of rolling them over.
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return Number.NaN;
  return utc - offsetMinutes * 60_000;
}

/**
 * Priority: in-app camera, then the photo's own capture time, then the photo
 * library creation time, then the registration time. Malformed or future
 * values (more than five minutes ahead) are treated as absent.
 */
export function resolveMealPhotoTime(evidence: MealPhotoTimeEvidence): ResolvedMealPhotoTime {
  const device = evidence.deviceOffsetMinutes;
  const camera = evidence.cameraAt ? Date.parse(evidence.cameraAt) : Number.NaN;
  if (plausible(camera, evidence.now))
    return {
      capturedAt: new Date(camera).toISOString(),
      utcOffsetMinutes: device,
      timeSource: 'camera',
    };
  if (evidence.exif) {
    const offset = evidence.exif.offsetMinutes ?? device;
    const instant = exifInstant(evidence.exif.localTime, offset);
    if (offset >= -720 && offset <= 840 && plausible(instant, evidence.now))
      return {
        capturedAt: new Date(instant).toISOString(),
        utcOffsetMinutes: offset,
        timeSource: 'exif',
      };
  }
  const asset = evidence.assetAt ? Date.parse(evidence.assetAt) : Number.NaN;
  if (plausible(asset, evidence.now))
    return {
      capturedAt: new Date(asset).toISOString(),
      utcOffsetMinutes: device,
      timeSource: 'asset',
    };
  return {
    capturedAt: new Date(Date.parse(evidence.importedAt)).toISOString(),
    utcOffsetMinutes: device,
    timeSource: 'imported',
  };
}

export class MealTimeInFutureError extends Error {
  constructor() {
    super('A meal time cannot be in the future.');
    this.name = 'MealTimeInFutureError';
  }
}

/**
 * Applies a manual date and time. The original automatic time stays in
 * `detectedAt` for "restore original time". The slot is recomputed only while
 * the person has not chosen one; a chosen slot stays and the list still sorts by time.
 */
export function applyManualMealTime(
  meal: MealEntry,
  time: { readonly occurredAt: string; readonly utcOffsetMinutes: number },
  now: string,
): MealEntry {
  const instant = Date.parse(time.occurredAt);
  if (!Number.isFinite(instant)) throw new RangeError('The meal time is invalid.');
  if (instant > Date.parse(now)) throw new MealTimeInFutureError();
  const occurredAt = new Date(instant).toISOString();
  return {
    ...meal,
    occurredAt,
    utcOffsetMinutes: time.utcOffsetMinutes,
    timeSource: 'manual',
    slot:
      meal.slotSource === 'auto'
        ? mealSlotForLocalTime(occurredAt, time.utcOffsetMinutes)
        : meal.slot,
    updatedAt: now,
  };
}

/** A person's slot choice wins over the time-based slot from then on. */
export function chooseMealSlot(meal: MealEntry, slot: MealSlot, now: string): MealEntry {
  return { ...meal, slot, slotSource: 'manual', updatedAt: now };
}

/**
 * Restores the automatically read time. Available only when `detectedAt`
 * exists; the restored source is the earliest photo's own time source.
 */
export function restoreDetectedMealTime(
  meal: MealEntry,
  detected: { readonly utcOffsetMinutes: number; readonly timeSource: MealPhotoTimeSource },
  now: string,
): MealEntry {
  if (!meal.detectedAt) throw new Error('This meal has no automatically read time.');
  return {
    ...meal,
    occurredAt: meal.detectedAt,
    utcOffsetMinutes: detected.utcOffsetMinutes,
    timeSource: detected.timeSource,
    slot:
      meal.slotSource === 'auto'
        ? mealSlotForLocalTime(meal.detectedAt, detected.utcOffsetMinutes)
        : meal.slot,
    updatedAt: now,
  };
}
