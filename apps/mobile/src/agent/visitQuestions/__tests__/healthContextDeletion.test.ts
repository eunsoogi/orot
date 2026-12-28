import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

// A saved Visit question was valid when it was saved. A health row that only
// falls inside its period no longer removes it (#3142); new evidence is still
// checked when it is reused. The memory of the questions stays for the person and
// leaves AI use, like a saved result that cites the period (#4583).
test.each([
  'medications',
  'measurements',
  'activity',
  'sleep',
  'symptoms',
] as const)(
  'keeps %s-derived saved questions and takes their memory out of AI use after an in-period row is deleted',
  async topic => {
    const f = await visitHealthFixture(topic);
    const memory = await f.memory();
    try {
      await f.save({ memory });
      await f.records.delete(
        topic === 'medications'
          ? 'dose_event'
          : topic === 'symptoms'
            ? 'symptom_entry'
            : 'health_observation',
        topic === 'medications' ? 'period-dose' : 'period-observation',
      );
      expect(await f.records.list('visit_question')).toHaveLength(1);
      expect(
        await memory.recall('기간별 건강 기록', { minSimilarity: 0 }),
      ).toEqual([]);
      const { rows } = await f.database.execute(
        'SELECT id FROM agent_memory_records',
      );
      expect(rows).toHaveLength(1);
      // Reusing the period as new evidence is still validated.
      expect(await f.prepared.revalidateEvidence([f.item])).toBe(false);
    } finally {
      await memory.close();
      f.close();
    }
  },
);

test('keeps the saved question when an in-period row is deleted during its memory write', async () => {
  const f = await visitHealthFixture();
  const memory = await f.memory();
  try {
    await f.save({
      memory: {
        remember: async input => {
          await f.records.delete('health_observation', f.observation.id);
          return memory.remember(input);
        },
      },
    });
    expect(await f.records.list('visit_question')).toHaveLength(1);
  } finally {
    await memory.close();
    f.close();
  }
});

test('keeps saved questions when rows inside or outside the period are moved or deleted', async () => {
  const f = await visitHealthFixture();
  try {
    await f.save();
    await f.records.put(
      'health_observation',
      healthObservation('outside', 'heart_rate', '2026-09-01T00:00:00Z'),
    );
    await f.records.delete('health_observation', 'outside');
    await f.records.put('health_observation', {
      ...f.observation,
      concept: 'step_count',
    });
    await f.records.delete('health_observation', f.observation.id);
    expect(await f.records.list('visit_question')).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('keeps saved questions and reviewed memory after a transcript correction of an in-period row', async () => {
  const f = await visitHealthFixture();
  const memory = await f.memory();
  try {
    await f.save({ memory });
    await f.database.execute(
      'INSERT INTO transcript_artifact_staleness (transcript_id, artifact_kind, artifact_id, superseded_segment_id, current_segment_id, invalidated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        'synthetic-transcript',
        'health_observation',
        f.observation.id,
        'old-segment',
        'new-segment',
        '2026-10-05T00:00:00Z',
      ],
    );
    expect(await f.records.list('visit_question')).toHaveLength(1);
    expect(
      await memory.recall('기간별 건강 기록', { minSimilarity: 0 }),
    ).toHaveLength(1);
  } finally {
    await memory.close();
    f.close();
  }
});
