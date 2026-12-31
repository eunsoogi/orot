import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openOpSqliteWorker } from '../../../test-support/opSqliteWorkerFixture';
import { chunk } from '../../storage/testSupport/vectorStore';
import { createLocalE5RagService } from '../localE5RagService';

/** Actual worker database, delivery gates and SQL receipts shared by ranked read controls. */
export const source = (id: string) => `source-${id}`;
export const page = ['a', 'b', 'c'].map(id => chunk(id, source(id)));
const day = '2026-10-01';
const options = {
  ranking: {
    lexicalWeight: 2,
    vectorWeight: 1,
    rrfConstant: 0,
    candidateLimit: 2,
  },
};
export const probes = (sql: string) =>
  sql.startsWith('SELECT COUNT(*) AS ready FROM main.sqlite_master');
export const beginsSetup = (sql: string) =>
  sql.startsWith('CREATE TABLE IF NOT EXISTS rag_embedding_models');

export function gate() {
  let open!: () => void;
  const waiting = new Promise<void>(done => {
    open = done;
  });
  return { waiting, open };
}

export async function openOwned(ids: readonly string[]) {
  const owner = openOpSqliteWorker(':memory:', false);
  const sql: string[] = [];
  const starts: number[] = [];
  let admitted = 0;
  let active = 0;
  let afterFtsCreate: (() => Promise<void>) | undefined;
  const tempSetupOwners: number[] = [];
  let queued: (() => void) | undefined;
  const database: SqlDatabase = {
    execute(statement, values) {
      sql.push(statement);
      if (statement === 'PRAGMA temp_store = MEMORY')
        tempSetupOwners.push(active);
      return owner.database.execute(statement, values);
    },
    transaction(operation) {
      const index = ++admitted;
      queued?.();
      let started = false;
      return owner.database
        .transaction(tx => {
          starts.push(index);
          started = true;
          active++;
          return operation({
            ...tx,
            async execute(statement, values) {
              sql.push(statement);
              const result = await tx.execute(statement, values);
              if (
                statement.startsWith('CREATE VIRTUAL TABLE temp.rag_fts_query_')
              )
                await afterFtsCreate?.();
              return result;
            },
          });
        })
        .finally(() => {
          if (started) active--;
        });
    },
  };
  try {
    await runMigrations(database);
    for (const id of ids) {
      await database.execute(
        'INSERT INTO source_records (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [source(id), day, day, day, JSON.stringify({ id: source(id) })],
      );
    }
    const embed = jest.fn(async (texts: readonly string[]) =>
      texts.map(() => Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0))),
    );
    const rag = createLocalE5RagService(database, {
      async prepare() {},
      embedBatch: embed,
      async cancel() {},
    });
    const search = async (query = 'consultation') =>
      (await rag.search(query, page, 2, options)).map(hit => [
        hit.chunk.id,
        hit.lexicalRank,
        hit.vectorRank,
        hit.score,
      ]);
    return {
      owner,
      sql,
      starts,
      tempSetupOwners,
      active: () => active,
      holdAfterFtsCreate(handler?: () => Promise<void>) {
        afterFtsCreate = handler;
      },
      search,
      embed,
      rag,
      queued(handler?: () => void) {
        queued = handler;
      },
    };
  } catch (error) {
    await owner.close();
    throw error;
  }
}
