import type { DoseEvent, HealthObservation } from '@orot/domain';
import {
  createRecordRepository,
  localQueryTimestampKey,
  type HealthObservationCursor,
  type HealthObservationPageCategory,
  type SqlDatabase,
} from '@orot/storage';
import { readSelectedStaleArtifacts } from '../healthEvidence/currentEvidenceChunks';
import type { AppliedHealthRecordRange } from './healthRecordRange';

export type HealthRecordEntry =
  | { readonly kind: 'health_observation'; readonly record: HealthObservation }
  | {
      readonly kind: 'dose_event';
      readonly record: Extract<DoseEvent, { eventKind: 'observed' }>;
      readonly medicationName?: string;
    };

/** Apple-calculated resting and walking heart rates stay out: the app keeps
 * them out of model evidence, so they cannot be offered as an attachment. */
export const selectableHealthRecordCategories = [
  'blood_pressure',
  'heart_rate',
  'steps',
  'body_mass',
  'workouts',
  'sleep',
  'medications',
  'other',
] as const satisfies readonly (HealthObservationPageCategory | 'medications')[];
export type SelectableHealthRecordCategory =
  (typeof selectableHealthRecordCategories)[number];

type Source = {
  readonly category: SelectableHealthRecordCategory;
  readonly buffered: readonly HealthRecordEntry[];
  /** Undefined before the first read; null after the last one. */
  readonly cursor?: HealthObservationCursor | null;
};
/** An immutable position, so a repeated screen read starts from the same place. */
export type HealthRecordPagePosition = {
  readonly range: AppliedHealthRecordRange;
  readonly sources: readonly Source[];
};

const pageSize = 50;

export function firstHealthRecordPage(
  category: SelectableHealthRecordCategory | 'all',
  range: AppliedHealthRecordRange,
): HealthRecordPagePosition {
  const categories =
    category === 'all' ? selectableHealthRecordCategories : [category];
  return {
    range,
    sources: categories.map(item => ({ category: item, buffered: [] })),
  };
}

type Repository = ReturnType<typeof createRecordRepository>;

async function refill(
  repository: Repository,
  source: Source,
  { fromInclusive, toInclusive }: AppliedHealthRecordRange,
): Promise<Source> {
  if (source.buffered.length || source.cursor === null) return source;
  const cursor = source.cursor ?? null;
  const { category } = source;
  if (category === 'medications') {
    const page = await repository.listHealthMedicationPage({
      cursor,
      fromInclusive,
      toInclusive,
    });
    const names = new Map(
      page.definitions.map(item => [item.id, item.displayText]),
    );
    return {
      category,
      cursor: page.nextCursor ?? null,
      buffered: page.doseEvents.map(record => ({
        kind: 'dose_event',
        record,
        medicationName: names.get(record.medicationDefinitionId),
      })),
    };
  }
  const page = await repository.listHealthObservationPage(cursor, pageSize, {
    category,
    fromInclusive,
    toInclusive,
  });
  return {
    category,
    cursor: page.nextCursor,
    buffered: page.records.map(record => ({
      kind: 'health_observation',
      record,
    })),
  };
}

function precedes(left: HealthRecordEntry, right: HealthRecordEntry) {
  const a = localQueryTimestampKey(left.record.effectiveAt);
  const b = localQueryTimestampKey(right.record.effectiveAt);
  return a > b || (a === b && left.record.id < right.record.id);
}

/** Merges the newest records of bounded, indexed category pages. A dense type
 * therefore neither hides a sparse one nor forces a scan of the whole table. */
export async function readHealthRecordPage(
  database: SqlDatabase,
  position: HealthRecordPagePosition,
): Promise<{
  readonly entries: readonly HealthRecordEntry[];
  readonly next: HealthRecordPagePosition | null;
}> {
  const repository = createRecordRepository(database);
  const sources = [...position.sources];
  const merged: HealthRecordEntry[] = [];
  while (merged.length < pageSize) {
    let first = -1;
    for (let index = 0; index < sources.length; index++) {
      sources[index] = await refill(
        repository,
        sources[index]!,
        position.range,
      );
      const head = sources[index]!.buffered[0];
      const best = sources[first]?.buffered[0];
      if (head && (!best || precedes(head, best))) first = index;
    }
    const source = sources[first];
    if (!source) break;
    merged.push(source.buffered[0]!);
    sources[first] = { ...source, buffered: source.buffered.slice(1) };
  }
  const stale = new Set(
    (
      await readSelectedStaleArtifacts(
        database,
        merged.map(({ kind, record }) => ({ kind, id: record.id })),
      )
    ).map(({ kind, id }) => kind + ':' + id),
  );
  return {
    entries: merged.filter(
      ({ kind, record }) => !stale.has(kind + ':' + record.id),
    ),
    next: sources.some(source => source.buffered.length || source.cursor)
      ? { range: position.range, sources }
      : null,
  };
}
