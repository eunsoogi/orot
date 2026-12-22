import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthObservation } from '@orot/domain';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import { workInTurns } from '../workInTurns';
import { quantitySensorSourceSql } from './quantitySensorSourceSql';
import { selectedPatternMemberLimit } from './healthPatternMemberLimit';
import { readSelectedPatternRecords } from './selectedPatternRecords';
import { readSelectedHealthPatternStepDays } from './healthPatternStepAggregate';
import { healthContextDays } from './window';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from './healthPatternPairing';

type Scope = HealthPatternSeries['scope'];
type Day = Readonly<{
  date: string;
  count: number;
  ids: readonly string[];
  from: string;
  through: string;
  latestPacketEnd: string;
}>;
export type SelectedStepOperand = Readonly<{
  scope: Scope;
  sourceKey: string;
  days: readonly Day[];
  records: readonly { kind: 'health_observation'; record: HealthObservation }[];
}>;

/** Selected metrics only: confirm the unchanged complete single-sensor cohort
 * and recover just the contributors of the app-authorized comparison days. */
export async function readSelectedPatternStepOperand(
  tx: SqlExecutor,
  scope: Scope,
  dates: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<SelectedStepOperand | undefined> {
  if (signal.aborted || !dates.size || dates.size > 56) return;
  const selected = await readSelectedHealthPatternStepDays(
    tx,
    healthContextDays(scope.window),
    scope.window.dataAvailableThrough,
    dates,
  );
  const ids = selected.flatMap(day => day.contributors ?? []);
  const admitted = new Set(ids);
  const sourceKey = selected[0]?.sensor;
  if (
    signal.aborted ||
    !sourceKey ||
    !ids.length ||
    ids.length > selectedPatternMemberLimit(scope.window) ||
    ids.length !== admitted.size ||
    selected.some(day => day.sensor !== sourceKey)
  )
    return;
  const records = await readSelectedPatternRecords(
    tx,
    ids,
    signal,
    (record, row) =>
      row.source_key === sourceKey &&
      record.concept.toLowerCase() === 'step_count' &&
      record.observationKind === 'measurement' &&
      record.value.kind === 'quantity' &&
      record.value.unit === 'count' &&
      Number.isSafeInteger(record.value.amount) &&
      record.value.amount >= 0,
    `${quantitySensorSourceSql} AS source_key`,
  );
  if (!records) return;
  const days: Day[] = [];
  for (const day of selected) {
    const members = day.contributors?.map(id => records.get(id));
    if (!members?.length || members.some(record => !record)) return;
    const sum = members.reduce(
      (total, record) =>
        total + (record?.value.kind === 'quantity' ? record.value.amount : NaN),
      0,
    );
    const latestPacketEnd = members.at(-1)?.endedAt;
    if (
      sum !== day.steps ||
      !Number.isSafeInteger(sum) ||
      typeof latestPacketEnd !== 'string' ||
      localQueryTimestampKey(latestPacketEnd) !== day.latestEndKey
    )
      return;
    days.push({
      date: day.date,
      count: sum,
      ids: day.contributors!,
      from: members[0]!.effectiveAt,
      through: members.at(-1)!.effectiveAt,
      latestPacketEnd,
    });
  }
  return {
    scope,
    sourceKey,
    days,
    records: [...records.values()].map(record => ({
      kind: 'health_observation',
      record,
    })),
  };
}

/** Registry callers supply the exact authorized daily contribution alias.
 * No partial/foreign-scope series nor individual raw packet leaves this operand. */
export async function projectSelectedPatternStepOperand(
  operand: SelectedStepOperand,
  scope: Scope,
  referenceForDay: (day: Day) => EvidenceReference | undefined,
  current: () => boolean,
  usePacketEnd = false,
): Promise<HealthPatternSeries | undefined> {
  if (scope !== operand.scope) return;
  const observations: HealthPatternSeries['observations'][number][] = [];
  const complete = await workInTurns(
    operand.days,
    current,
    day => {
      const reference = referenceForDay(day);
      if (!reference) return false;
      observations.push({
        from: day.from,
        through: usePacketEnd ? day.latestPacketEnd : day.through,
        value: day.count,
        count: day.ids.length,
        sourceKey: operand.sourceKey,
        references: [reference],
      });
    },
    day => day.ids.length,
  );
  if (!complete) return;
  return {
    scope,
    metric: 'steps',
    unit: 'count',
    projection: HEALTH_PATTERN_PROJECTION.steps,
    sourceKey: operand.sourceKey,
    observations,
  };
}
