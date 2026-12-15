import { standaloneHealthSummaryFixture } from '../testSupport/standaloneHealthSummaryFixture';
import { readStandaloneSavedHealthSummary } from '../../storage/standaloneSavedHealthSummary';
import { createAgentMemory } from '@orot/agent-memory';
import { runMigrations, type SqlDatabase } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createGeneratedReportReader } from '../readers';

const id = 'synthetic-identical-id';
const createdAt = '2032-01-01T00:00:00Z';

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

async function seed(database: SqlDatabase, text: string) {
  await runMigrations(database);
  await database.execute(
    'INSERT INTO visit_questions (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
    [
      id,
      createdAt,
      createdAt,
      createdAt,
      JSON.stringify({ appointmentId: id, questionText: text }),
    ],
  );
  const memory = await createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(database),
    embedder: {
      embed: async texts => texts.map(() => new Float32Array([1, 0])),
    },
  });
  await memory.remember({
    memoryKey: id,
    text,
    kind: 'reviewed_interaction',
    provenance: {
      sourceIds: ['synthetic-source'],
      reviewState: 'human_reviewed',
    },
  });
  await memory.close();
}

test.each([false, true])(
  'report catalog stops before its metadata read when retired at schema settlement: %s',
  async retired => {
    const a = createHealthEvidenceTestDatabase();
    const b = createHealthEvidenceTestDatabase();
    const started = deferred();
    const finish = deferred();
    const select = jest.fn();
    try {
      await seed(a.database, 'synthetic A');
      await seed(b.database, 'synthetic B');
      const owner: SqlDatabase = {
        transaction: a.database.transaction.bind(a.database),
        async execute(query, params) {
          if (query.includes('sqlite_master')) {
            const result = await a.database.execute(query, params);
            started.release();
            await finish.wait;
            return result;
          }
          select();
          return a.database.execute(query, params);
        },
      };
      let current = owner;
      const reader = createGeneratedReportReader(
        owner,
        undefined,
        db => db === current,
      );
      const listing = reader.list();
      await started.wait;
      if (retired) current = b.database;
      finish.release();
      if (retired) {
        await expect(listing).rejects.toThrow('Report catalog owner retired.');
        expect(select).not.toHaveBeenCalled();
      } else {
        await expect(listing).resolves.toEqual(
          expect.arrayContaining([
            expect.objectContaining({ key: 'visit:' + id, createdAt }),
          ]),
        );
        expect(select).toHaveBeenCalledTimes(1);
      }
    } finally {
      finish.release();
      a.close();
      b.close();
    }
  },
);

test.each([false, true])(
  'the saved-memory list never starts body SQL in a retired transaction: %s',
  async retired => {
    const a = createHealthEvidenceTestDatabase();
    const b = createHealthEvidenceTestDatabase();
    const bodyRead = jest.fn();
    try {
      await seed(a.database, 'synthetic A');
      await seed(b.database, 'synthetic B');
      const owner: SqlDatabase = {
        execute: a.database.execute.bind(a.database),
        transaction(operation) {
          return a.database.transaction(tx => {
            if (retired) current = b.database;
            return operation({
              ...tx,
              execute(query, params) {
                bodyRead();
                return tx.execute(query, params);
              },
            });
          });
        },
      };
      let current = owner;
      const listing = readSavedLocalMemoryDatabase(
        owner,
        () => current === owner,
      );
      if (retired) {
        await expect(listing).rejects.toThrow(
          'Saved memory read owner retired.',
        );
        expect(bodyRead).not.toHaveBeenCalled();
      } else {
        await expect(listing).resolves.toEqual(
          expect.arrayContaining([
            expect.objectContaining({ text: 'synthetic A' }),
          ]),
        );
        expect(bodyRead).toHaveBeenCalled();
      }
    } finally {
      a.close();
      b.close();
    }
  },
);

test.each([false, true])(
  'the same saved report identity only reads the listing connection after transaction admission: %s',
  async retired => {
    const a = await standaloneHealthSummaryFixture('Synthetic A body');
    const b = await standaloneHealthSummaryFixture('Synthetic B body');
    const entered = deferred();
    const release = deferred();
    const body = jest.fn();
    try {
      expect(a.row.id).toBe(b.row.id);
      expect(a.row.createdAt).toBe(b.row.createdAt);
      const original: SqlDatabase = {
        execute: a.database.execute.bind(a.database),
        async transaction(operation) {
          entered.release();
          await release.wait;
          return a.database.transaction(tx =>
            operation({
              ...tx,
              execute(query, parameters) {
                body();
                return tx.execute(query, parameters);
              },
            }),
          );
        },
      };
      let current = original;
      const snapshot = readStandaloneSavedHealthSummary(
        original,
        a.row,
        new AbortController().signal,
        () => current === original,
      );
      await entered.wait;
      if (retired) current = b.database;
      release.release();
      if (retired) {
        await expect(snapshot).resolves.toBeNull();
        expect(body).not.toHaveBeenCalled();
      } else {
        expect((await snapshot)?.serialized).toContain('Synthetic A body');
        expect(body).toHaveBeenCalledTimes(1);
      }
    } finally {
      release.release();
      a.close();
      b.close();
    }
  },
);
