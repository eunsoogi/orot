import {
  compareTimestamps,
  type DailyReportOutput,
  type DailyReportSourceRecord,
} from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { isRecordedWorkout } from '../../healthEvidence/healthContext/dailyReportBehaviorHistory';
import {
  conflictingDailyReportIndexes,
  incomparableDailyReportIndexes,
} from './dailyReportFacts';
import { hasSevereReportBloodPressure } from './dailyReportGuidance';
import { formatTime, t } from '../../i18n';
import { civilTimeFormatter } from '../../i18n/civilTime';

type Claim = DailyReportOutput['supportedContext'][number];
type Interval = { readonly start: string; readonly end: string };
const valid = (value: string) => Number.isFinite(Date.parse(value));

function temporalClaim(point: string, workout: Interval, zone: string) {
  try {
    const clock = (time: string) => formatTime(new Date(time), zone);
    const offsetClock = civilTimeFormatter('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
      hourCycle: 'h23',
    });
    // Distinct offsets across a DST fold need explicit labels. If two local
    // times round to the same displayed minute, do not render an ambiguous span.
    const roundTripOffset = (time: string) =>
      offsetClock
        .formatToParts(new Date(time))
        .find(part => part.type === 'timeZoneName')?.value;
    const times = [point, workout.start, workout.end];
    const offsets = new Set(times.map(roundTripOffset));
    if (offsets.has(undefined)) return undefined;
    const labels = times.map(time =>
      offsets.size > 1 ? offsetClock.format(new Date(time)) : clock(time),
    );
    if (labels[0] === labels[2] || labels[1] === labels[2]) return undefined;
    return t('dailyReport.interpretation.heartDuringWorkout', {
      point: labels[0]!,
      start: labels[1]!,
      end: labels[2]!,
    });
  } catch {
    // Optional interpretation must not fail generation if the host cannot format the exact interval.
    return undefined;
  }
}

/** The heart rate of a single measurement that is given for one instant. */
function isPointHeartRate(
  record: Extract<
    LocalHealthEvidenceRecord,
    { kind: 'health_observation' }
  >['record'],
) {
  const { effectiveAt, endedAt, value } = record;
  return (
    record.concept === 'heart_rate' &&
    record.observationKind === 'measurement' &&
    value.kind === 'quantity' &&
    value.unit === 'count/min' &&
    Number.isFinite(value.amount) &&
    value.amount > 0 &&
    (!endedAt ||
      (valid(endedAt) && compareTimestamps(endedAt, effectiveAt) === 0))
  );
}

/** One sentence, written by the app, when a heart rate that the reply chose was measured
 * during a recorded workout of the same day. `chosen` holds snapshot positions in the
 * order of the reply, and the first match is used. The sentence states only that the two
 * times overlap. It says nothing about exertion, a cause or a normal heart rate, and
 * urgent blood pressure guidance stands without it. */
export function heartDuringWorkoutClaim(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  chosen: readonly number[],
  window: DailyReportCalendarWindow['dataWindow'],
): Claim[] {
  if (!window || hasSevereReportBloodPressure(values)) return [];
  const excluded = new Set([
    ...conflictingDailyReportIndexes(values),
    ...incomparableDailyReportIndexes(values),
  ]);
  const inWindow = (time: string) =>
    valid(time) &&
    compareTimestamps(time, window.fromInclusive) >= 0 &&
    compareTimestamps(time, window.toExclusive) < 0;
  const usable = (index: number) => {
    const item = values[index];
    return item?.kind === 'health_observation' &&
      !excluded.has(index) &&
      inWindow(item.record.effectiveAt)
      ? item
      : undefined;
  };
  const workouts = values.flatMap((_, index) => {
    const item = usable(index);
    const end = item?.record.endedAt;
    return item && end && isRecordedWorkout(item) && inWindow(end)
      ? [{ index, start: item.record.effectiveAt, end }]
      : [];
  });
  const reference = (index: number) => {
    const { source, recordId } = sources[index]!;
    return { source, recordId };
  };
  for (const index of chosen) {
    const record = usable(index)?.record;
    if (!record || !isPointHeartRate(record)) continue;
    const point = record.effectiveAt;
    for (const workout of workouts) {
      if (
        compareTimestamps(point, workout.start) < 0 ||
        compareTimestamps(point, workout.end) >= 0
      )
        continue;
      const text = temporalClaim(point, workout, window.timeZone);
      if (text)
        return [
          {
            text,
            sourceReferences: [reference(index), reference(workout.index)],
          },
        ];
    }
  }
  return [];
}
