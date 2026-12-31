import type { HealthObservation } from '@orot/domain';
import type { createRecordRepository, SqlDatabase } from '@orot/storage';

export const scopedPatternMutationCases = [
  'unchanged',
  'outside-write',
  'other-turn',
  'saved-memory',
  'other-kind',
  'outside-delete',
  'outside-add-delete',
  'inside-edit',
  'inside-delete',
  'inside-add',
  'inside-edit-restore',
  'inside-add-delete',
  'unknown-schema',
] as const;
type Mode = (typeof scopedPatternMutationCases)[number];

/** Change only actual synthetic repository rows after the protected comparison
 * has been read. Restored cases positively check the final original bytes so
 * a snapshot-only proof cannot accidentally satisfy the mutation witness. */
export async function mutateSelectedPatternScope(
  database: SqlDatabase,
  repository: ReturnType<typeof createRecordRepository>,
  inside: HealthObservation,
  outside: HealthObservation,
  mode: Mode,
  unrelated: Awaited<
    ReturnType<
      typeof import('./unrelatedReportWrites').prepareUnrelatedReportWrites
    >
  >,
) {
  const edit = (row: HealthObservation) => ({
    ...row,
    value: { kind: 'quantity' as const, amount: 80, unit: 'kg' },
  });
  if (mode === 'other-turn') await unrelated.turn();
  if (mode === 'saved-memory') await unrelated.memory();
  if (mode === 'other-kind')
    await repository.put('symptom_entry', {
      id: 'outside-kind',
      effectiveAt: inside.effectiveAt,
      recordedAt: inside.recordedAt ?? inside.effectiveAt,
      ingestedAt: inside.ingestedAt ?? inside.effectiveAt,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      description: 'Synthetic unrelated symptom',
      status: 'active',
    });
  if (mode === 'outside-write')
    await repository.put('health_observation', edit(outside));
  if (mode === 'outside-delete')
    await repository.delete('health_observation', outside.id);
  if (mode === 'inside-edit')
    await repository.put('health_observation', edit(inside));
  if (mode === 'inside-delete')
    await repository.delete('health_observation', inside.id);
  if (mode === 'inside-add')
    await repository.put('health_observation', {
      ...inside,
      id: 'new-selected-sample',
    });
  if (mode === 'inside-edit-restore') {
    await repository.put('health_observation', edit(inside));
    expect(await repository.get('health_observation', inside.id)).not.toEqual(
      inside,
    );
    await repository.put('health_observation', inside);
    expect(await repository.get('health_observation', inside.id)).toEqual(
      inside,
    );
  }
  if (mode === 'inside-add-delete' || mode === 'outside-add-delete') {
    const temporary = {
      ...(mode === 'inside-add-delete' ? inside : outside),
      id: 'transient-synthetic-row',
    };
    await repository.put('health_observation', temporary);
    expect(await repository.get('health_observation', temporary.id)).toEqual(
      temporary,
    );
    await repository.delete('health_observation', temporary.id);
    expect(await repository.get('health_observation', temporary.id)).toBeNull();
  }
  if (mode === 'unknown-schema') {
    // A real unclassified connection control must not become an outside write,
    // even though the exact data and final table inventory are unchanged.
    await database.execute(
      'CREATE TABLE synthetic_scope_unknown (marker INTEGER)',
    );
    await database.execute('DROP TABLE synthetic_scope_unknown');
  }
}
