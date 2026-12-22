import type { HealthObservation } from '@orot/domain';
import type { AppleDerivedHeartRateCategory } from '@orot/storage';
import {
  appleDerivedHeartRateCategories,
  classifyAppleDerivedHeartRate,
} from '@orot/storage';
import {
  calendarMonthsFirstDay,
  dateKey,
  dayFormatter,
  dayStart,
} from '../healthEvidence/healthContext/calendarDate';
import { t } from '../i18n';
import { deviceTimeZone } from '../i18n/civilTime';
import {
  bloodPressureComponent,
  pairBloodPressureComponents,
} from './bloodPressure/readingPairs';

export type HealthRecordCategory =
  | 'blood_pressure'
  | 'heart_rate'
  | AppleDerivedHeartRateCategory
  | 'steps'
  | 'body_mass'
  | 'workouts'
  | 'sleep'
  | 'medications'
  | 'other';

export type HealthObservationCategory = Exclude<
  HealthRecordCategory,
  'medications'
>;

export type HealthRecordPeriod =
  'month' | 'three_months' | 'six_months' | 'year' | 'all';

const categoryOrder: readonly HealthRecordCategory[] = [
  'blood_pressure',
  'heart_rate',
  ...appleDerivedHeartRateCategories,
  'steps',
  'body_mass',
  'workouts',
  'sleep',
  'medications',
  'other',
];

export interface HealthRecordsDetailSelection {
  readonly category: HealthRecordCategory;
  readonly period: HealthRecordPeriod;
}

/** Keeps every mockup category reachable, including types with no imported rows. */
export function healthRecordCategories(): readonly HealthRecordCategory[] {
  return categoryOrder;
}

/** Filters result data; horizontal chips keep every type reachable independently. */
export function filterHealthRecordCategories(
  categories: readonly HealthRecordCategory[],
  selected: HealthRecordCategory | 'all',
): HealthRecordCategory[] {
  const visible = categoryOrder.filter(category =>
    categories.includes(category),
  );
  if (selected === 'all') return visible;
  return visible.filter(category => category === selected);
}

export interface BloodPressureReading {
  readonly id: string;
  readonly effectiveAt: string;
  readonly systolic: HealthObservation | null;
  readonly diastolic: HealthObservation | null;
}

export function healthRecordCategoryTitle(
  category: HealthRecordCategory,
): string {
  switch (category) {
    case 'blood_pressure':
      return t('healthRecords.category.blood_pressure');
    case 'heart_rate':
      return t('healthRecords.category.heart_rate');
    case 'resting_heart_rate':
      return t('healthkit.commonObservations.restingHeartRate');
    case 'walking_heart_rate_average':
      return t('healthkit.commonObservations.walkingHeartRateAverage');
    case 'steps':
      return t('healthRecords.category.steps');
    case 'body_mass':
      return t('healthRecords.category.body_mass');
    case 'workouts':
      return t('healthRecords.category.workouts');
    case 'sleep':
      return t('healthRecords.category.sleep');
    case 'medications':
      return t('healthRecords.category.medications');
    case 'other':
      return t('healthRecords.category.other');
  }
}

export function healthRecordPeriodTitle(period: HealthRecordPeriod): string {
  switch (period) {
    case 'month':
      return t('healthRecords.period.month');
    case 'three_months':
      return t('healthRecords.period.three_months');
    case 'six_months':
      return t('healthRecords.period.six_months');
    case 'year':
      return t('healthRecords.period.year');
    case 'all':
      return t('healthRecords.period.all');
  }
}

/** Keeps chart and detail classification anchored to the imported observation concept. */
export function classifyHealthObservation(
  observation: HealthObservation,
): HealthObservationCategory {
  if (bloodPressureComponent(observation.concept)) return 'blood_pressure';
  const derived = classifyAppleDerivedHeartRate(observation);
  if (derived) return derived;
  switch (observation.concept) {
    case 'heart_rate':
      return 'heart_rate';
    case 'workout_duration':
      return 'workouts';
    case 'step_count':
      return 'steps';
    case 'body_mass':
      return 'body_mass';
    case 'HKCategoryTypeIdentifierSleepAnalysis':
      return 'sleep';
    default:
      return 'other';
  }
}

/** Pairs only components that share the same imported HealthKit correlation ID. */
export function groupBloodPressureObservations(
  observations: readonly HealthObservation[],
): BloodPressureReading[] {
  return pairBloodPressureComponents(
    observations.filter(
      observation =>
        classifyHealthObservation(observation) === 'blood_pressure',
    ),
  );
}

/** Uses whole-day period starts and excludes future-dated imported observations. */
export function filterObservationsByPeriod(
  observations: readonly HealthObservation[],
  period: HealthRecordPeriod,
  now: string,
  timeZone?: string,
): HealthObservation[] {
  return filterObservationsFrom(
    observations,
    healthRecordPeriodStart(period, now, timeZone),
    now,
  );
}

/** Applies a start that was already resolved, so a later day or timezone cannot move it. */
export function filterObservationsFrom(
  observations: readonly HealthObservation[],
  from: Date | null,
  now: string,
): HealthObservation[] {
  const end = new Date(now).getTime();
  const start = from?.getTime() ?? Number.NEGATIVE_INFINITY;
  return sortObservations(
    observations.filter(item => {
      const effectiveAt = new Date(item.effectiveAt).getTime();
      return effectiveAt >= start && effectiveAt <= end;
    }),
  );
}

/**
 * Local midnight that opens the period, shared by reads, paging cutoffs and
 * filters. Only the start is a whole day: callers still end at `now`, which
 * keeps future-dated imports out. `all` has no start. A screen that pages
 * passes the timezone it opened with so that every page has the same start.
 */
export function healthRecordPeriodStart(
  period: HealthRecordPeriod,
  now: string,
  timeZone: string = deviceTimeZone(),
): Date | null {
  if (period === 'all') return null;
  const months =
    period === 'month'
      ? 1
      : period === 'three_months'
        ? 3
        : period === 'six_months'
          ? 6
          : 12;
  const calendar = dayFormatter(timeZone);
  const today = dateKey(calendar, new Date(now).getTime());
  return new Date(dayStart(calendarMonthsFirstDay(today, months), calendar));
}

function sortObservations(
  observations: readonly HealthObservation[],
): HealthObservation[] {
  return [...observations].sort((left, right) => {
    const byTime = right.effectiveAt.localeCompare(left.effectiveAt);
    return byTime || left.id.localeCompare(right.id);
  });
}
