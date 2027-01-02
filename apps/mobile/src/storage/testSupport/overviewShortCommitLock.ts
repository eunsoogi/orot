import { openOpSqliteWorker } from '../../../test-support/opSqliteWorkerFixture';
import type { SqlExecutor } from '@orot/storage';
import { localDatabaseCommitWaitSql } from '../localDatabaseCommitWait';

const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');

/** Keep a real independent read-only file connection behind the actual
 * the native owner transaction scheduler. Rollback journal EXCLUSIVE reproduces a
 * short SQLite commit lock without borrowing the writer connection. */
export async function overviewShortCommitLock(releaseDuringRead: boolean) {
  const directory = fs.mkdtempSync(
    path.join(tmpdir(), 'overview-commit-lock-'),
  );
  const file = path.join(directory, 'fixture.sqlite');
  const writer = openOpSqliteWorker(file, false);
  let reader: ReturnType<typeof openOpSqliteWorker> | undefined;
  let closed = false;
  let release: Promise<unknown> | undefined;
  let locked = false;
  const statements: string[] = [];
  try {
    await writer.database.execute(
      'CREATE TABLE health_context_generation (singleton INTEGER PRIMARY KEY)',
    );
    await writer.database.execute(
      'INSERT INTO health_context_generation VALUES (1)',
    );
    await writer.database.execute(
      'CREATE TABLE healthkit_sync_checkpoints (checkpoint_key TEXT, value TEXT, updated_at TEXT)',
    );
    const opened = openOpSqliteWorker(file, true);
    reader = opened;
    // Prime an already-open read-only connection and use SQLite's fail-fast
    // default, resolving any different fixture-engine defaults explicitly.
    await opened.database.execute('PRAGMA busy_timeout = 0');
    await opened.database.execute('SELECT * FROM health_context_generation');
    await writer.database.execute('BEGIN EXCLUSIVE');
    locked = true;
    return {
      statements,
      close: async () => {
        closed = true;
        await opened.close();
      },
      handle: {
        execute: (sql: string) => {
          statements.push(sql);
          return opened.database.execute(sql);
        },
        transaction: (work: (tx: SqlExecutor) => Promise<void>) =>
          opened.database.transaction(tx =>
            work({
              async execute(sql, bindings) {
                statements.push(sql);
                const read = tx.execute(sql, bindings);
                if (releaseDuringRead && !release) {
                  release = new Promise(resolve => setTimeout(resolve, 20))
                    .then(() => writer.database.execute('COMMIT'))
                    .then(() => {
                      locked = false;
                    });
                }
                return read;
              },
            }),
          ),
      },
      verifySingleWait() {
        expect(
          statements.filter(sql => sql === localDatabaseCommitWaitSql),
        ).toHaveLength(1);
        expect(
          statements.filter(sql => sql.includes('health_context_generation')),
        ).toHaveLength(1);
      },
      async finish() {
        try {
          await release;
          if (locked) await writer.database.execute('ROLLBACK');
        } finally {
          if (!closed) await opened.close();
          await writer.close();
          fs.rmSync(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await reader?.close();
    await writer.close();
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
