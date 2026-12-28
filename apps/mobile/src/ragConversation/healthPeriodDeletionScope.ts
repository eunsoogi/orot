import { localQueryTimestampKey } from '@orot/storage';
import {
  EMPTY_MEASUREMENTS_TOPIC,
  MEASUREMENT_TOPIC_PREFIX,
  normalizeMeasurementConcept,
  sqliteLower,
} from '../storage/measurementPeriodTopic';

import type {
  RemovedRecord,
  RemovedRowFacts,
} from '../storage/localDataClearEvents';

const key = (value: unknown) =>
  typeof value === 'string' ? localQueryTimestampKey(value) : undefined;
const less = (a?: string, b?: string) =>
  a !== undefined && b !== undefined && a < b;

/** Whether a committed removal can change a saved health period aggregate,
 * as the delete and move triggers of `visitQuestionPeriods` decide: some
 * edit takes the row from a counted version to an uncounted one, or the
 * row's last version was counted and is deleted. */
export function removalTouchesPeriod(
  removed: RemovedRecord,
  topic: unknown,
  window: { readonly fromInclusive?: unknown; readonly toExclusive?: unknown },
) {
  const versions = [removed, ...(removed.later ?? [])];
  const counted = versions.map(row =>
    deletedRowTouchesPeriod(row, topic, window),
  );
  const deleted = !removed.later?.length || removed.deleted === true;
  return (
    counted.some((now, index) => now && counted[index + 1] === false) ||
    (deleted && counted[counted.length - 1] === true)
  );
}

/** Whether a row with these facts counts in a saved health period aggregate.
 * This is the in-memory form of `healthPeriodDeletionGuards`
 * (storage/healthPeriodContributorGuards.ts), the SQL rule that withdraws
 * saved period questions, so displayed and saved questions agree. A row with
 * an unreadable time counts as a contributor. */
export function deletedRowTouchesPeriod(
  row: RemovedRowFacts,
  topic: unknown,
  window: { readonly fromInclusive?: unknown; readonly toExclusive?: unknown },
): boolean {
  try {
    const from = key(window.fromInclusive);
    const to = key(window.toExclusive);
    if (from === undefined || to === undefined) return true;
    const time = key(row.effectiveAt);
    const point = (at?: string) => !less(at, from) && less(at, to);
    switch (row.kind) {
      case 'medication_definition':
      case 'medication_assertion':
        return topic === 'medications';
      case 'dose_event':
        return topic === 'medications' && point(time);
      case 'symptom_entry': {
        const started = key(row.startedAt) ?? time;
        return topic === 'symptoms' && point(started);
      }
      case 'health_observation':
        return observationTouches(row, topic, from, to, time, point);
      default:
        return false;
    }
  } catch {
    return true;
  }
}

function observationTouches(
  row: RemovedRowFacts,
  topic: unknown,
  from: string,
  to: string,
  time: string | undefined,
  point: (at?: string) => boolean,
) {
  const kind = row.observationKind;
  if (
    kind === undefined ||
    ['diagnosis', 'allergy', 'procedure'].includes(kind)
  )
    return false;
  const raw = row.concept;
  const concept = raw === undefined ? undefined : sqliteLower(raw);
  const end = key(row.endedAt);
  const numeric = row.numeric === true;
  const measurement = kind === 'measurement';
  const activity =
    concept !== undefined &&
    ['step_count', 'workout_duration'].includes(concept);
  const overlaps = less(time, to) && less(from, end);
  if (topic === EMPTY_MEASUREMENTS_TOPIC) return false;
  if (topic === 'measurements')
    return (
      (measurement &&
        numeric &&
        concept !== undefined &&
        !activity &&
        point(time)) ||
      (raw === 'workout_duration' && overlaps && less(time, end))
    );
  if (typeof topic === 'string' && topic.startsWith(MEASUREMENT_TOPIC_PREFIX)) {
    const kindTopic = topic.slice(MEASUREMENT_TOPIC_PREFIX.length);
    return (
      (measurement &&
        numeric &&
        concept !== undefined &&
        !activity &&
        normalizeMeasurementConcept(concept) === kindTopic &&
        point(time)) ||
      (kindTopic === 'heart_rate' &&
        raw === 'workout_duration' &&
        overlaps &&
        less(time, end))
    );
  }
  if (topic === 'activity')
    return (
      (measurement || concept === 'workout_duration') &&
      numeric &&
      activity &&
      point(time)
    );
  if (topic === 'sleep')
    return (
      (raw === 'HKCategoryTypeIdentifierSleepAnalysis' || raw === 'sleep') &&
      overlaps
    );
  return false;
}
