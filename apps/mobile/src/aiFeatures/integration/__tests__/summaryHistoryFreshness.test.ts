import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { createSymptomSummaryPersistence } from '../symptomSummaryPersistence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';

const savedRows = async (f: Awaited<ReturnType<typeof healthContextFixture>>) =>
  Number(
    (
      await f.database.execute(
        'SELECT COUNT(*) AS n FROM symptom_summary_runs WHERE id = ?',
        [f.saved.id],
      )
    ).rows[0]?.n,
  );

// #3142: an in-period edit that is later reversed keeps the saved row.
test('history keeps a saved summary row after an in-period edit is reversed', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.append({ ...f.saved, inputLineage: 'complete' });
    await f.repository.put('health_observation', {
      ...f.inside,
      value: { kind: 'quantity', amount: 99, unit: 'count/min' },
    });
    await f.repository.put('health_observation', f.inside);
    const persistence = createSymptomSummaryPersistence({
      storage: async () => f.storage,
      data: async () => ({ ...localData([]).data, readHealthContext: f.read }),
      registry: new LocalEvidenceReferenceRegistry(),
    });
    await persistence.history.read(f.saved.id);
    expect(await savedRows(f)).toBe(1);
  } finally {
    f.close();
  }
});

// #3142: deleting a row that only falls inside the period keeps the saved row.
test('history keeps a saved summary row when an in-period row is deleted during restore', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.append({ ...f.saved, inputLineage: 'complete' });
    const persistence = createSymptomSummaryPersistence({
      storage: async () => f.storage,
      data: async () => ({
        ...localData([]).data,
        async readHealthContext(window, topics) {
          const report = await f.read(window, topics);
          await f.repository.delete('health_observation', 'inside');
          return report;
        },
      }),
      registry: new LocalEvidenceReferenceRegistry(),
    });
    await persistence.history.read(f.saved.id);
    expect(await savedRows(f)).toBe(1);
  } finally {
    f.close();
  }
});

test('a deleted summary ID cannot be recreated while history is restoring', async () => {
  const f = await healthContextFixture();
  try {
    const saved = { ...f.saved, inputLineage: 'complete' as const };
    await f.storage.append(saved);
    const persistence = createSymptomSummaryPersistence({
      storage: async () => f.storage,
      data: async () => ({
        ...localData([]).data,
        async readHealthContext(window, topics) {
          const report = await f.read(window, topics);
          await f.database.execute(
            'DELETE FROM symptom_summary_runs WHERE id = ?',
            [saved.id],
          );
          await expect(f.storage.append(saved)).rejects.toThrow();
          return report;
        },
      }),
      registry: new LocalEvidenceReferenceRegistry(),
    });
    expect(await persistence.history.read(saved.id)).toBeNull();
  } finally {
    f.close();
  }
});
