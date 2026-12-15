import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';

const statement = 'UPDATE synthetic_recent_contention SET value=value+1';
const fixtureId = 'synthetic-recent-contention-file';

async function seedAgent(database: SqlDatabase) {
  await new SqlCipherAgentMemoryStorage(database).append({
    id: 'synthetic-agent-admission',
    text: 'Synthetic retained memory',
    vector: new Float32Array([1]),
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt: Date.parse('2026-11-24T01:00:00Z'),
    reinforcements: 0,
    meta: {
      memoryKey: 'synthetic-agent-admission',
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
}

// Writer-settlement re-admission was removed: repeated writers neither refuse
// a first page nor make it consult the owner's retry check again.
test.each(['agent', 'media'] as const)(
  'repeated writers neither refuse nor re-admit the %s first page',
  async mode => {
    const f = openInterleavableRecentSourceDatabase();
    let release: (() => void) | undefined;
    const writes: Promise<unknown>[] = [];
    const agent = mode === 'agent';
    const database: SqlDatabase = guardedNativeDatabase({
      async execute(query, parameters) {
        if (query === statement)
          await new Promise<void>(resolve => {
            release = resolve;
            if (agent) setImmediate(resolve);
          });
        return f.database.execute(query, parameters);
      },
      async transaction(operation) {
        try {
          await f.database.transaction(operation);
        } finally {
          if (!agent) release?.();
        }
      },
    });
    try {
      await prepareBorrowedDatabase(f.database);
      await f.database.execute(
        'CREATE TABLE synthetic_recent_contention(value INTEGER)',
      );
      await f.database.execute(
        'INSERT INTO synthetic_recent_contention VALUES(0)',
      );
      await seedAgent(f.database);
      await createRecordRepository(f.database).put('source_record', {
        id: fixtureId,
        sourceKind: 'medical_document',
        ingestedAt: '2026-11-25T01:00:00Z',
        title: 'Synthetic protected file',
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      const signal = new AbortController().signal;
      const newWriter = () => writes.push(database.execute(statement));
      const current = () => true;
      let admitted = 0;
      const canRetry = jest.fn(async () => {
        if (admitted++ < 3) newWriter();
        return true;
      });
      newWriter();
      if (agent) {
        const page = readProtectedRecentMaterialPage(
          { database, isCurrent: current },
          undefined,
          { signal, isCurrent: current, canRetry },
        );
        const result = await page;
        try {
          expect(result.kind).toBe('complete');
          if (result.kind === 'complete')
            expect(result.rows.map(row => row.key)).toContain(
              'memory:agent:synthetic-agent-admission',
            );
        } finally {
          result.witness.dispose();
        }
      } else {
        expect(
          (
            await readCommittedRecentSourcePage(
              database,
              undefined,
              signal,
              canRetry,
            )
          ).map(row => row.id),
        ).toEqual([fixtureId]);
      }
      expect(canRetry).not.toHaveBeenCalled();
      await Promise.all(writes);
    } finally {
      release?.();
      await Promise.allSettled(writes);
      f.close();
    }
  },
);

test.each(['active', 'background and resume'] as const)(
  'a dirty writer transaction does not refuse the agent catalog for its current owner: %s',
  async journey => {
    const f = openInterleavableRecentSourceDatabase();
    const database = f.database;
    let firstWrite!: () => void;
    const dirty = new Promise<void>(resolve => {
      firstWrite = resolve;
    });
    let secondWrite!: () => void;
    const nextStatement = new Promise<void>(resolve => {
      secondWrite = resolve;
    });
    let writer: Promise<void> | undefined;
    const retired = new AbortController();
    try {
      await prepareBorrowedDatabase(database);
      await database.execute(
        'CREATE TABLE synthetic_recent_contention(value INTEGER)',
      );
      await database.execute(
        'INSERT INTO synthetic_recent_contention VALUES(0)',
      );
      await seedAgent(database);
      const lease = { database, isCurrent: () => true };
      writer = database.transaction(async tx => {
        await tx.execute(statement);
        firstWrite();
        // The first mutation is no longer pending, but COMMIT has not occurred.
        await nextStatement;
        await tx.execute(statement);
      });
      await dirty;
      const canRetry = jest.fn(async () => true);
      const read = (signal: AbortSignal) =>
        readProtectedRecentMaterialPage(lease, undefined, {
          signal,
          isCurrent: () => !signal.aborted,
          canRetry,
        });
      let page = read(retired.signal);
      let old: Promise<unknown> | undefined;
      if (journey === 'background and resume') {
        old = Promise.allSettled([page]);
        retired.abort();
        page = read(new AbortController().signal);
      }
      secondWrite();
      await writer;
      if (old)
        expect(await old).toEqual([
          { status: 'rejected', reason: expect.any(Error) },
        ]);
      const result = await page;
      try {
        expect(result.kind).toBe('complete');
        if (result.kind === 'complete')
          expect(result.rows.map(row => row.key)).toContain(
            'memory:agent:synthetic-agent-admission',
          );
      } finally {
        result.witness.dispose();
      }
      expect(canRetry).not.toHaveBeenCalled();
    } finally {
      retired.abort();
      secondWrite();
      await Promise.allSettled([writer]);
      f.close();
    }
  },
);
