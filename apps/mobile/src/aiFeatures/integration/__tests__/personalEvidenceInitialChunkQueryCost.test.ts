import {
  prepareBorrowedDatabase,
  withMigratedConnection,
} from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { protectedSqlRead } from '../../../storage/guardedMutationBoundary';
import { readCurrentEvidenceChunks } from '../../../healthEvidence/currentEvidenceChunks';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';
import { healthObservation } from '../testSupport/personalEvidenceTestSupport';

test('ordinary personal-record tool reports the exact chunk lookup cost before ranking', async () => {
  await withMigratedConnection(openOpSqliteFileQueue(), async f => {
    const repository = createRecordRepository(f.database);
    for (let index = 0; index < 16; index++) {
      const row = healthObservation(
        'synthetic-record-' + index,
        [],
        70 + index,
      );
      if (row.kind !== 'health_observation')
        throw Error('Invalid synthetic row.');
      await repository.put(row.kind, row.record);
    }
    let chunkSql = 0;
    const ordered: string[] = [];
    f.observeSubmit(sql => {
      if (
        /FROM health_observations r WHERE r\.id (?:= \?|IN \()[^]*?AND/.test(
          sql,
        ) &&
        !sql.includes('ORDER BY')
      ) {
        expect(protectedSqlRead(sql)).toBe(true);
        chunkSql++;
        ordered.push('exact-chunk-sql');
      }
    });
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(f.database),
      repository: createLocalHealthEvidenceRepository(f.database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: {
        index: async () => {},
        search: async (_query, chunks, limit = 8) => {
          ordered.push('rank');
          return chunks.slice(0, limit).map(chunk => ({
            chunk,
            score: 1,
            lexicalRank: 1,
            vectorRank: 1,
          }));
        },
      },
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
      candidate => candidate.id === 'local-personal-records',
    );
    if (!tool) throw Error('Missing stock personal-record tool.');
    const found = await tool.search({
      operationRunId: 'synthetic-query-cost',
      operationKey: 'personal',
      input: { query: 'weight' },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 6,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    expect(chunkSql).toBe(2);
    expect(ordered.slice(0, 3)).toEqual([
      'exact-chunk-sql',
      'exact-chunk-sql',
      'rank',
    ]);
    expect(found).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ sourceKind: 'personal_record' }),
      ]),
    });
  });
});

test('keeps mixed typed identity order, tombstones, and oversized-row fallback', async () => {
  await withMigratedConnection(openOpSqliteFileQueue(), async f => {
    const writer = createRecordRepository(f.database);
    for (const id of ['later', 'shared', 'stale', 'large', 'small']) {
      const row = healthObservation(id, []);
      if (row.kind !== 'health_observation') throw Error('Invalid row.');
      await writer.put(row.kind, {
        ...row.record,
        ...(id === 'large'
          ? { value: { kind: 'text' as const, text: 'x'.repeat(70 * 1024) } }
          : {}),
      });
    }
    const at = '2026-01-02T08:00:00.000Z';
    await writer.put('encounter', {
      id: 'shared',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      encounterKind: 'outpatient',
      summary: 'Synthetic encounter',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    await f.database.execute(
      'INSERT INTO transcript_artifact_staleness (transcript_id, artifact_kind, artifact_id, superseded_segment_id, current_segment_id, invalidated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['t', 'health_observation', 'stale', 'old', 'new', at],
    );
    const selected = [
      { kind: 'health_observation', id: 'later' },
      { kind: 'health_observation', id: 'shared' },
      { kind: 'health_observation', id: 'stale' },
      { kind: 'encounter', id: 'shared' },
      { kind: 'health_observation', id: 'later' },
      { kind: 'health_observation', id: 'large' },
      { kind: 'health_observation', id: 'small' },
    ] as const;
    const expected = await readCurrentEvidenceChunks(f.database, selected);
    const submissions: string[] = [];
    f.observeSubmit(sql =>
      submissions.push(
        sql.startsWith('SELECT * FROM (WITH admitted')
          ? 'batch'
          : sql.includes('FROM encounters r')
            ? 'encounter'
            : 'scalar',
      ),
    );
    const actual = await readCurrentEvidenceChunks(
      f.database,
      selected,
      undefined,
      true,
    );
    expect(actual).toEqual(expected);
    expect(actual.map(chunk => chunk.metadata.evidenceId)).toEqual([
      'later',
      'shared',
      'shared',
      'large',
      'small',
    ]);
    expect(submissions).toEqual([
      'batch',
      'encounter',
      'batch',
      'scalar',
      'scalar',
    ]);
  });
});

test('cancellation during a submitted exact batch discards its results before another lookup', async () => {
  const f = openOpSqliteFileQueue();
  const operation = new AbortController();
  let entered!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>(done => (entered = done));
  const held = new Promise<void>(done => (release = done));
  let pending: ReturnType<typeof readCurrentEvidenceChunks> | undefined;
  try {
    await prepareBorrowedDatabase(f.database);
    const writer = createRecordRepository(f.database);
    const ids = Array.from({ length: 9 }, (_, index) => 'synthetic-' + index);
    for (const id of ids) {
      const row = healthObservation(id, []);
      if (row.kind !== 'health_observation') throw Error('Invalid row.');
      await writer.put(row.kind, row.record);
    }
    const submissions = jest.fn();
    f.observeSubmit(submissions);
    f.delayWorker(async sql => {
      if (sql.startsWith('SELECT * FROM (WITH admitted')) {
        entered();
        await held;
      }
    });
    pending = readCurrentEvidenceChunks(
      f.database,
      ids.map(id => ({ kind: 'health_observation', id })),
      operation.signal,
      true,
    );
    await Promise.race([
      blocked,
      pending.then(() => {
        throw Error('Expected exact worker gate');
      }),
    ]);
    operation.abort();
    release();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(submissions).toHaveBeenCalledTimes(1);
    expect(f.events.at(-1)?.event).toBe('ROLLBACK;');
  } finally {
    release();
    await pending?.catch(() => undefined);
    await f.close();
  }
});

test('manual SQL controls remain submitted while owned controls retain physical receipts', async () => {
  const f = openOpSqliteFileQueue();
  const raw = ['BEGIN', 'SAVEPOINT s', 'ROLLBACK TO s', 'ROLLBACK'];
  const tx = ['BEGIN TRANSACTION;', 'COMMIT;'];
  const witness = 'SELECT ? AS witness';
  const submitted = jest.fn(),
    workers = jest.fn();
  const delayed: string[] = [],
    controls: string[] = [];
  f.observeSubmit(submitted);
  f.observeWorker(workers);
  f.observeControl(sql => controls.push(sql));
  f.delayWorker(async sql => {
    delayed.push(sql);
  });
  try {
    for (const sql of raw) await f.database.execute(sql);
    await f.database.transaction(async transaction => {
      const result = await transaction.execute(witness, [65]);
      expect(result.rows).toEqual([{ witness: 65 }]);
    });
    expect(submitted.mock.calls.map(([sql]) => sql)).toEqual([...raw, witness]);
    expect(submitted).toHaveBeenLastCalledWith(witness, [65]);
    expect(delayed).toEqual([...raw, witness]);
    expect(workers.mock.calls.map(([sql, , owned]) => [sql, owned])).toEqual([
      ...raw.map(sql => [sql, false]),
      [tx[0], true],
      [witness, false],
      [tx[1], true],
    ]);
    expect(
      workers.mock.calls.every(
        ([, elapsed]) => Number.isFinite(elapsed) && elapsed >= 0,
      ),
    ).toBe(true);
    expect(controls).toEqual([raw[0], ...raw.slice(2), ...tx]);
  } finally {
    await f.close();
  }
});
