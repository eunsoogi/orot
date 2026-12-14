import type { HealthObservation } from '@orot/domain';
import { isCanonicalWorkoutDisplayRecord } from '@orot/storage';
import type { ChartSeries } from '../ui/charts';
import {
  dateKey,
  dayFormatter,
  shiftDate,
} from '../healthEvidence/healthContext/calendarDate';
import { t } from '../i18n';
import {
  isWorkoutDurationAmount,
  pooledWorkoutDurationSeries,
  workoutDurationConcept,
  workoutDurationUnit,
} from './workoutDurationAggregation';
import { provenanceLabel } from './healthRecordsDetailPresentation';

/** One daily series across imports, retaining source labels on the measured buckets. */
export function workoutDurationPreviewSeries(
  records: readonly HealthObservation[],
  timeZone: string,
  clipped: boolean,
): ChartSeries[] {
  const formatter = dayFormatter(timeZone);
  const buckets = new Map<string, { value: number; sources: Set<string> }>();
  const sessions = new Set<string>();
  const admitted = new Map(records.map(record => [record.id, record]));
  for (const observation of records) {
    const { value } = observation;
    const time = Date.parse(observation.effectiveAt);
    if (
      observation.concept !== workoutDurationConcept ||
      value.kind !== 'quantity' ||
      value.unit !== workoutDurationUnit ||
      !isWorkoutDurationAmount(value.amount) ||
      !Number.isFinite(time) ||
      sessions.has(observation.id) ||
      !isCanonicalWorkoutDisplayRecord(observation, admitted)
    )
      continue;
    const date = dateKey(formatter, time);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) continue;
    sessions.add(observation.id);
    const bucket = buckets.get(date) ?? {
      value: 0,
      sources: new Set<string>(),
    };
    const total = bucket.value + value.amount;
    if (!Number.isFinite(total)) continue;
    bucket.value = total;
    bucket.sources.add(provenanceLabel(observation));
    buckets.set(date, bucket);
  }
  const dates = [...buckets.keys()].sort();
  if (!dates.length) return [];
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  // Keep month-sized absent-day positions without making zeros or selectable measurements.
  const extent = (Date.parse(last) - Date.parse(first)) / 86400_000;
  const axis =
    extent <= 31
      ? Array.from({ length: extent + 1 }, (_, i) => shiftDate(first, i))
      : dates;
  const label = t('healthRecords.category.workouts');
  return [
    {
      id: pooledWorkoutDurationSeries,
      label,
      unit: workoutDurationUnit,
      style: 'primary',
      points: axis.map(x => {
        const bucket = buckets.get(x);
        return {
          x,
          value: bucket?.value ?? null,
          source: bucket ? [...bucket.sources].sort().join(', ') : label,
          ...(bucket && clipped && x === first ? { partial: true } : {}),
        };
      }),
    },
  ];
}
