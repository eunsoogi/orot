import type { EvidenceReference } from '@orot/agent-runtime';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../testSupport/localEvidenceTestSupport';
import { readSelectedPatternSleepOperand } from '../selectedPatternSleepOperand';
import { projectSelectedPatternSleepOperand } from '../selectedPatternSleepSeries';

test('selected sleep hydrates only chosen outcomes’ intact contributor intervals', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    for (const [id, from, through] of [
      ['primary-a', '2026-10-02T22:00:00Z', '2026-10-03T02:30:00Z'],
      ['primary-b', '2026-10-03T02:00:00Z', '2026-10-03T05:00:00Z'],
      ['primary-c', '2026-10-03T06:00:00Z', '2026-10-03T07:00:00Z'],
      ['different-night', '2026-10-03T22:00:00Z', '2026-10-04T06:00:00Z'],
    ] as const) {
      const fixture = healthObservation(
        id,
        'HKCategoryTypeIdentifierSleepAnalysis',
        from,
        'healthkit',
        'imported',
        through,
      );
      await repository.put('health_observation', {
        ...fixture,
        ingestedAt: through,
        value: { kind: 'text', text: '3' },
      });
    }
    const scope = {
      window: {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-06T00:00:00Z',
        timeZone: 'UTC',
      },
    };
    const signal = new AbortController();
    const selected = new Set(['2026-10-03']);
    let operand: Awaited<ReturnType<typeof readSelectedPatternSleepOperand>>;
    await database.transaction(async tx => {
      operand = await readSelectedPatternSleepOperand(
        tx,
        scope,
        'asleep-duration',
        selected,
        signal.signal,
      );
    });
    expect(operand?.records.map(({ record }) => record.id)).toEqual([
      'primary-a',
      'primary-b',
      'primary-c',
    ]);
    if (!operand) throw Error('Missing owned sleep operand.');
    const refs = new Map(
      operand.records.map(({ record }) => [
        record.id,
        {
          sourceKind: 'personal_record',
          sourceId: record.id,
          sourceRevision: 's1',
          evidenceId: record.id,
          evidenceRevision: 'e1',
          locator: null,
          effectiveTime: null,
          reviewState: 'reviewed',
        } satisfies EvidenceReference,
      ]),
    );
    const current = () => true;
    expect(
      (await projectSelectedPatternSleepOperand(operand, scope, refs, current))
        ?.observations,
    ).toEqual([expect.objectContaining({ count: 3, value: 28_800 })]);
    expect(
      await projectSelectedPatternSleepOperand(
        operand,
        { ...scope },
        refs,
        current,
      ),
    ).toBeUndefined();
    refs.delete('primary-b');
    expect(
      await projectSelectedPatternSleepOperand(operand, scope, refs, current),
    ).toBeUndefined();
    signal.abort();
    await expect(
      readSelectedPatternSleepOperand(
        database,
        scope,
        'wake-clock',
        selected,
        signal.signal,
      ),
    ).resolves.toBeUndefined();
  } finally {
    close();
  }
});
