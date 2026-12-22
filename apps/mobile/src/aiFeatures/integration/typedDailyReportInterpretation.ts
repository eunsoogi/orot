import { compareTimestamps } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { isRecordedWorkout } from '../../healthEvidence/healthContext/dailyReportBehaviorHistory';
import {
  conflictingDailyReportIndexes,
  incomparableDailyReportIndexes,
} from './dailyReportFacts';
import type { ProjectedReportModelClaim } from './dailyReportModelAnalysis';
import { formatTime, t } from '../../i18n';
import { civilTimeFormatter } from '../../i18n/civilTime';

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

/** Add context only where it is not already present in either cited record.
 * A verified temporal overlap does not show exertion, causation or a comparison
 * with normal heart rate. The model's arbitrary wording is never stored. */
export function renderTypedDailyReportClaims(
  claims: readonly ProjectedReportModelClaim[],
  values: readonly LocalHealthEvidenceRecord[],
  window?: DailyReportCalendarWindow['dataWindow'],
): ProjectedReportModelClaim[] {
  const base = claims.filter(claim => claim.kind === 'action');
  if (!window || base.length === claims.length) return base;
  const conflicts = new Set([
    ...conflictingDailyReportIndexes(values),
    ...incomparableDailyReportIndexes(values),
  ]);
  const pulses = new Map<string, string>();
  const workouts = new Map<string, Interval>();
  const inWindow = (time: string) =>
    valid(time) &&
    compareTimestamps(time, window.fromInclusive) >= 0 &&
    compareTimestamps(time, window.toExclusive) < 0;
  values.forEach((item, index) => {
    if (item.kind !== 'health_observation') return;
    const record = item.record;
    const { effectiveAt, endedAt } = record;
    if (!inWindow(effectiveAt) || conflicts.has(index)) return;
    if (isRecordedWorkout(item) && endedAt && inWindow(endedAt)) {
      workouts.set(record.id, { start: effectiveAt, end: endedAt });
    } else if (
      record.concept === 'heart_rate' &&
      record.observationKind === 'measurement' &&
      record.value.kind === 'quantity' &&
      record.value.unit === 'count/min' &&
      Number.isFinite(record.value.amount) &&
      record.value.amount > 0 &&
      (!endedAt ||
        (valid(endedAt) && compareTimestamps(endedAt, effectiveAt) === 0))
    )
      pulses.set(record.id, effectiveAt);
  });
  let didRender = false;
  return claims.flatMap(claim => {
    if (claim.kind === 'action') return [claim];
    if (didRender || claim.sourceReferences.length !== 2) return [];
    if (claim.sourceReferences.some(ref => ref.source !== 'health_observation'))
      return [];
    const ids = claim.sourceReferences.map(ref => ref.recordId);
    const point = ids.map(id => pulses.get(id)).find(Boolean);
    const workout = ids.map(id => workouts.get(id)).find(Boolean);
    if (
      !point ||
      !workout ||
      compareTimestamps(point, workout.start) < 0 ||
      compareTimestamps(point, workout.end) >= 0
    )
      return [];
    const text = temporalClaim(point, workout, window.timeZone);
    if (!text) return [];
    didRender = true;
    return [{ ...claim, text }];
  });
}
