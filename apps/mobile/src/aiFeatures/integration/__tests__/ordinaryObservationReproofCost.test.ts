import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { protectedSqlRead } from '../../../storage/guardedMutationBoundary';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../../storage/protectedReadEpoch';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';
import {
  healthObservation,
  referenceOnly,
} from '../testSupport/personalEvidenceTestSupport';

test('stock personal-record reproof batches only the current admitted observation identities', async () => {
  const f = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(f.database);
  try {
    await prepareBorrowedDatabase(database);
    const writer = createRecordRepository(database);
    for (let i = 0; i < 8; i++) {
      const row = healthObservation('synthetic-record-' + i, [], 70 + i);
      if (row.kind !== 'health_observation')
        throw Error('Invalid synthetic row.');
      await writer.put(row.kind, row.record);
    }
    const observe = jest.fn((sql: string, args?: readonly unknown[]) => {
      if (!/FROM health_observations r WHERE r\.id (?:= \?|IN \()/u.test(sql))
        return;
      expect(protectedSqlRead(sql)).toBe(true);
      return args;
    });
    const submissions = () =>
      observe.mock.results.flatMap(result =>
        result.type === 'return' && result.value
          ? [result.value.filter(value => typeof value === 'string')]
          : [],
      );
    const caller: SqlDatabase = {
      execute: (sql, args) => database.execute(sql, args),
      transaction: work =>
        database.transaction(tx =>
          work({
            ...tx,
            execute(sql, args) {
              observe(sql, args);
              return tx.execute(sql, args);
            },
          }),
        ),
    };
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(caller),
      repository: createLocalHealthEvidenceRepository(database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: {
        index: async () => {},
        search: async (_query, chunks) =>
          chunks.map(chunk => ({
            chunk,
            score: 1,
            lexicalRank: 1,
            vectorRank: 1,
          })),
      },
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
      candidate => candidate.id === 'local-personal-records',
    );
    if (!tool) throw Error('Missing stock personal-record tool.');
    const signal = new AbortController().signal;
    const output = await tool.search({
      operationRunId: 'synthetic-current-reproof',
      operationKey: 'personal',
      input: { query: 'weight' },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 6,
      maxPayloadBytes: 64 * 1024,
      signal,
    });
    if ('status' in output) throw Error('Unexpected stock lookup outcome.');
    const refs = output.items.map(referenceOnly);
    expect(refs).toHaveLength(1);
    const summary = registry.resolve(refs[0]!);
    const locator = summary?.locator;
    if (
      !locator ||
      typeof locator !== 'object' ||
      !('kind' in locator) ||
      locator.kind !== 'health_overview' ||
      locator.topic !== 'sensor_summary' ||
      !Array.isArray(locator.references)
    )
      throw Error(
        'Expected the stock aggregate with original-member provenance.',
      );
    const wanted = locator.references.map((ref: unknown) => {
      if (
        !ref ||
        typeof ref !== 'object' ||
        !('evidenceId' in ref) ||
        typeof ref.evidenceId !== 'string'
      )
        throw Error('Invalid synthetic member provenance.');
      return ref.evidenceId;
    });
    expect(wanted.length).toBeGreaterThan(1);
    expect(wanted.length).toBeLessThanOrEqual(8);

    observe.mockClear();
    const concurrent = acquireIndependentReadEpoch(database);
    if (!concurrent?.current()) throw Error('Missing guarded read epoch.');
    try {
      expect(await registry.revalidateEvidence(refs, signal)).toBe(true);
      expect(concurrent.current()).toBe(true);
      expect(submissions().map(batch => [...batch].sort())).toEqual([
        [...wanted].sort(),
      ]);
      observe.mockClear();
      // An identity stays the same even when its canonical payload is revised.
      const latest = healthObservation(wanted[1]!, [], 99);
      if (latest.kind !== 'health_observation')
        throw Error('Invalid revision.');
      await writer.put(latest.kind, latest.record);
      expect(concurrent.current()).toBe(false);
      expect(await registry.revalidateEvidence(refs, signal)).toBe(false);
      expect(submissions().map(batch => [...batch].sort())).toEqual([
        [...wanted].sort(),
      ]);
    } finally {
      concurrent.dispose();
    }
  } finally {
    await f.close();
  }
});
