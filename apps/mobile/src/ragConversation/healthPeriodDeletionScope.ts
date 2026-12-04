import { localQueryTimestampKey } from '@orot/storage';

/** A row as it was just before a committed deletion removed it. */
export type DeletedRowSnapshot = {
  readonly kind: string;
  readonly record: unknown;
};

type Row = {
  readonly effectiveAt?: unknown;
  readonly startedAt?: unknown;
  readonly endedAt?: unknown;
  readonly concept?: unknown;
  readonly observationKind?: unknown;
  readonly value?: {
    readonly kind?: unknown;
    readonly amount?: unknown;
    readonly unit?: unknown;
  };
};

const key = (value: unknown) =>
  typeof value === 'string' ? localQueryTimestampKey(value) : undefined;
const less = (a?: string, b?: string) =>
  a !== undefined && b !== undefined && a < b;

/** Whether deleting this row can change a saved health period aggregate.
 * This is the in-memory form of `healthPeriodDeletionGuards`
 * (storage/healthPeriodContributorGuards.ts), the SQL rule that withdraws
 * saved period questions, so displayed and saved questions agree. A row with
 * an unreadable time counts as a contributor. */
export function deletedRowTouchesPeriod(
  deleted: DeletedRowSnapshot,
  topic: unknown,
  window: { readonly fromInclusive?: unknown; readonly toExclusive?: unknown },
): boolean {
  try {
    const from = key(window.fromInclusive);
    const to = key(window.toExclusive);
    if (from === undefined || to === undefined) return true;
    const row = (deleted.record ?? {}) as Row;
    const time = key(row.effectiveAt);
    const point = (at?: string) => !less(at, from) && less(at, to);
    switch (deleted.kind) {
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
  row: Row,
  topic: unknown,
  from: string,
  to: string,
  time: string | undefined,
  point: (at?: string) => boolean,
) {
  const kind = row.observationKind;
  if (
    kind === undefined ||
    kind === null ||
    ['diagnosis', 'allergy', 'procedure'].includes(String(kind))
  )
    return false;
  const raw = typeof row.concept === 'string' ? row.concept : undefined;
  const concept = raw?.toLowerCase();
  const end = key(row.endedAt);
  const numeric =
    row.value?.kind === 'quantity' &&
    typeof row.value.amount === 'number' &&
    typeof row.value.unit === 'string';
  const measurement = kind === 'measurement';
  const activity =
    concept !== undefined &&
    ['step_count', 'workout_duration'].includes(concept);
  const overlaps = less(time, to) && less(from, end);
  if (topic === 'measurements')
    return (
      (measurement &&
        numeric &&
        concept !== undefined &&
        !activity &&
        point(time)) ||
      (raw === 'workout_duration' && overlaps && less(time, end))
    );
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
