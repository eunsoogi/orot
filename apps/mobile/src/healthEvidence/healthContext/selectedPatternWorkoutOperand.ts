import type { EvidenceReference } from '@orot/agent-runtime';
import { compareTimestamps, type HealthObservation } from '@orot/domain';
import {
  localQueryTimestampKey,
  parseRecord,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import { workInTurns } from '../workInTurns';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from './healthPatternPairing';
import { selectedPatternMemberLimit } from './healthPatternMemberLimit';
import {
  readPatternWorkoutProjection,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';
import { healthContextDays, validateHealthContextWindow } from './window';

type Scope = HealthPatternSeries['scope'];
type WorkoutClockMetric = 'workout-start-clock' | 'workout-end-clock';
type WorkoutMetric =
  | WorkoutClockMetric
  | 'workout-active-minutes'
  | 'workout-elapsed-minutes'
  | 'workout-sessions';

export function isPatternWorkoutClock(
  metric: string,
): metric is WorkoutClockMetric {
  return metric === 'workout-start-clock' || metric === 'workout-end-clock';
}
export type SelectedWorkoutOperand = Readonly<{
  scope: Scope;
  metric: WorkoutMetric;
  sourceKey: string;
  records: readonly Readonly<{
    kind: 'health_observation';
    record: HealthObservation;
  }>[];
  days: readonly Readonly<{
    from: string;
    through: string;
    aggregate: PatternWorkoutDay;
    ids: readonly string[];
  }>[];
}>;
/** A selected comparison consumes this only in its existing protected
 * transaction. Source, day and alias checks are shared with recommendation. */
export async function readSelectedPatternWorkoutOperand(
  tx: SqlExecutor,
  scope: Scope,
  metric: WorkoutMetric,
  pairedDates: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<SelectedWorkoutOperand | undefined> {
  if (signal.aborted || !pairedDates.size || pairedDates.size > 92) return;
  const { from, to } = validateHealthContextWindow(scope.window);
  if (
    to - from > 92 * 86_400_000 ||
    scope.window.typedHeartRateCategory ||
    scope.window.doseHistory
  )
    return;
  const calendar = healthContextDays(scope.window);
  const selected = await readPatternWorkoutProjection(
    tx,
    calendar,
    scope.window.dataAvailableThrough,
    pairedDates,
  );
  const ids = [...selected.values()].flatMap(day => day.lineage?.ids ?? []);
  const expected = new Set(ids);
  if (
    signal.aborted ||
    !ids.length ||
    ids.length > selectedPatternMemberLimit(scope.window) ||
    ids.length !== expected.size
  )
    return;
  const { rows } = await readSelectedEvidenceRows(
    tx,
    `SELECT r.id, r.effective_at, r.payload_json FROM health_observations r
     JOIN json_each(?) member ON member.value = r.id
     WHERE ${currentEvidenceCondition('health_observation')}
       AND length(CAST(r.payload_json AS BLOB)) <= 16384
     ORDER BY r.id`,
    [JSON.stringify(ids)],
    signal,
  );
  if (signal.aborted || rows.length !== ids.length) return;
  const originals = new Map<string, HealthObservation>();
  const parsed = await workInTurns(
    rows,
    () => !signal.aborted,
    row => {
      if (
        typeof row.id !== 'string' ||
        !expected.delete(row.id) ||
        typeof row.effective_at !== 'string' ||
        typeof row.payload_json !== 'string'
      )
        return false;
      const record = parseRecord(
        'health_observation',
        JSON.parse(row.payload_json),
      );
      if (
        record.id !== row.id ||
        compareTimestamps(record.effectiveAt, row.effective_at) !== 0 ||
        !record.endedAt ||
        !record.workout ||
        record.concept !== 'workout_duration' ||
        record.value.kind !== 'quantity' ||
        record.value.unit !== 'min' ||
        record.provenance.source?.system !== 'healthkit' ||
        record.provenance.origin !== 'imported'
      )
        return false;
      originals.set(record.id, record);
    },
  );
  if (!parsed) return;
  let sourceKey: string | undefined;
  const days: SelectedWorkoutOperand['days'][number][] = [];
  const complete = await workInTurns(
    calendar,
    () => !signal.aborted,
    day => {
      const aggregate = selected.get(day.date);
      const lineage = aggregate?.lineage;
      if (!aggregate || !lineage) return true;
      if (sourceKey && sourceKey !== lineage.sourceKey) return false;
      sourceKey = lineage.sourceKey;
      const items = lineage.ids.map(id => originals.get(id)!);
      const fromAt = items
        .map(record => record.effectiveAt)
        .sort(compareTimestamps)[0]!;
      const through = items
        .map(record => record.endedAt!)
        .sort(compareTimestamps)
        .at(-1)!;
      if (
        (isPatternWorkoutClock(metric) &&
          !matchesClockBounds(aggregate, fromAt, through)) ||
        day.partial ||
        compareTimestamps(fromAt, day.fromInclusive) < 0 ||
        compareTimestamps(through, day.toExclusive) >= 0
      )
        return false;
      days.push({ from: fromAt, through, aggregate, ids: lineage.ids });
    },
    day => selected.get(day.date)?.lineage?.ids.length ?? 0,
  );
  if (!complete) return;
  if (!sourceKey || !days.length) return;
  return {
    scope,
    metric,
    sourceKey,
    days,
    records: ids.map(id => ({
      kind: 'health_observation',
      record: originals.get(id)!,
    })),
  };
}

export function projectSelectedPatternWorkoutOperand(
  operand: SelectedWorkoutOperand,
  scope: Scope,
  referencesByRecordId: ReadonlyMap<string, EvidenceReference>,
  dayReference: (
    day: SelectedWorkoutOperand['days'][number],
  ) => EvidenceReference | undefined,
): HealthPatternSeries | undefined {
  if (operand.scope !== scope) return;
  const { metric, sourceKey } = operand;
  const observations: HealthPatternSeries['observations'][number][] = [];
  for (const day of operand.days) {
    const references = day.ids.flatMap(id => {
      const reference = referencesByRecordId.get(id);
      return reference ? [reference] : [];
    });
    if (references.length !== day.ids.length) return;
    const value =
      metric === 'workout-sessions'
        ? day.aggregate.sessions
        : metric === 'workout-active-minutes'
          ? day.aggregate.activeMinutes
          : day.aggregate.elapsedMinutes;
    observations.push({
      from: day.from,
      through: day.through,
      sourceKey,
      count: references.length,
      ...(isPatternWorkoutClock(metric) ? {} : { value }),
      references,
      ...(references.length > 1
        ? { dayReference: () => dayReference(day) }
        : {}),
    });
  }
  return {
    scope,
    metric,
    sourceKey,
    projection: HEALTH_PATTERN_PROJECTION[metric],
    unit: isPatternWorkoutClock(metric)
      ? 'local-minute'
      : metric === 'workout-sessions'
        ? 'count'
        : 'minutes',
    observations,
  };
}

/** Reprove aggregate clock endpoints from the same exact selected originals. */
function matchesClockBounds(
  day: PatternWorkoutDay,
  from: string,
  through: string,
) {
  const clocks = day.clockBounds;
  return (
    !!clocks &&
    localQueryTimestampKey(from) ===
      localQueryTimestampKey(clocks.firstStartAt) &&
    localQueryTimestampKey(through) === day.latestEndKey &&
    localQueryTimestampKey(through) ===
      localQueryTimestampKey(clocks.latestEndAt)
  );
}
