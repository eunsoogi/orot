import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { reportObservation } from './dailyReportFailureStageFixtures';
import type { prepareUnrelatedReportWrites } from './unrelatedReportWrites';
export const outsideDiseaseScope = {
  ...reportObservation,
  id: 'synthetic-disease-outside',
  effectiveAt: '2026-09-01T01:00:00Z',
  recordedAt: '2026-09-01T01:00:00Z',
  ingestedAt: '2026-09-01T01:00:00Z',
};
const inside = {
  ...reportObservation,
  effectiveAt: '2026-10-02T10:00:00Z',
  recordedAt: '2026-10-02T10:00:00Z',
  ingestedAt: '2026-10-02T10:00:00Z',
};

export const diseaseScopeMutationModes = [
  'unchanged',
  'outside-edit',
  'outside',
  'inside',
  'inside-add',
  'inside-delete',
  'other-turn',
  'saved-memory',
] as const;
/** One change of the records while a model call is pending. */
export async function mutateDiseaseScope(
  db: SqlDatabase,
  mode: (typeof diseaseScopeMutationModes)[number],
  writes: Awaited<ReturnType<typeof prepareUnrelatedReportWrites>>,
) {
  const repository = createRecordRepository(db);
  expect(await repository.get('health_observation', inside.id)).toEqual(inside);
  if (mode === 'outside') {
    expect(
      await repository.get('health_observation', outsideDiseaseScope.id),
    ).toEqual(outsideDiseaseScope);
    await repository.delete('health_observation', outsideDiseaseScope.id);
    expect(
      await repository.get('health_observation', outsideDiseaseScope.id),
    ).toBeNull();
  } else if (mode === 'outside-edit') {
    await repository.put('health_observation', {
      ...outsideDiseaseScope,
      value: { kind: 'quantity', amount: 88, unit: 'count/min' },
    });
  } else if (mode === 'inside-add') {
    await repository.put('health_observation', {
      ...inside,
      id: 'synthetic-disease-inside-new',
    });
  } else if (mode === 'inside-delete') {
    await repository.delete('health_observation', inside.id);
  } else if (mode === 'other-turn') await writes.turn();
  else if (mode === 'saved-memory') await writes.memory();
  else if (mode !== 'unchanged') {
    const changed = {
      ...inside,
      value: { kind: 'quantity' as const, amount: 88, unit: 'count/min' },
    };
    await repository.put('health_observation', changed);
    expect(await repository.get('health_observation', inside.id)).toEqual(
      changed,
    );
  }
}
