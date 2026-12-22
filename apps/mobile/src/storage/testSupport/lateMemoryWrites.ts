import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  deleteMemory,
  launch,
  saveMemory,
  tablesWithText,
  withdraw,
  type State,
} from './deletedMemoryText';
import { withSavedReports } from './savedReportsOverOneRecord';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

/** Runs a product flow on `database` and returns how it ended. `typeLater` receives how the person adds
 * an instruction. */
export type Flow = (
  database: SqlDatabase,
  typeLater: (type: () => Promise<boolean | undefined>) => void,
) => Promise<string>;

/** Delete the memory right before the k-th database call of a flow, for every
 * k. The deletion is the one of the memory list, and no product check is
 * skipped. Returns the calls after which text stayed on the device: once the
 * request stopped, or once the app ended instead and started again. */
export async function textLeftByDeletionAt(
  state: State,
  flow: Flow,
  typed: 'after the deletion' | 'as soon as possible' = 'after the deletion',
) {
  const directory = mkdtempSync(join(tmpdir(), 'late-memory-write-'));
  const file = (name: string) => join(directory, `${name}.sqlite`);
  const open = async <T>(
    name: string,
    work: (database: SqlDatabase) => Promise<T>,
  ) => {
    const connection = openSqliteTestDatabase(file(name));
    try {
      // Only the order of the writes matters here, not a power loss.
      await connection.database.execute('PRAGMA synchronous = OFF');
      return await work(guardedNativeDatabase(connection.database));
    } finally {
      connection.close();
    }
  };
  const run = async (position: number) => {
    let outcome = '';
    copyFileSync(file('seed'), file('run'));
    let calls = 0;
    let deleted = false;
    await open('run', async guarded => {
      let type: (() => Promise<boolean | undefined>) | undefined;
      let done = false;
      let own = false;
      const before = async () => {
        if (own) return;
        calls += 1;
        own = true;
        try {
          if (calls === position) {
            // A withdrawn memory is no evidence any more, so both come at once.
            await withdraw(guarded, state);
            deleted = (await deleteMemory(guarded)) === true;
          }
          if (!done && (deleted || typed === 'as soon as possible'))
            done = (await type?.()) === true;
        } finally {
          own = false;
        }
      };
      const database: SqlDatabase = {
        ...guarded,
        execute: async (sql, parameters) => {
          await before();
          return guarded.execute(sql, parameters);
        },
        transaction: async work => {
          await before();
          return guarded.transaction(work);
        },
      };
      aliasProtectedReadEpoch(guarded, database);
      outcome = await flow(database, value => {
        type = value;
      });
    });
    if (!deleted) return { calls, deleted, outcome, left: false };
    copyFileSync(file('run'), file('ended'));
    const stopped = await open('run', async database => {
      if ((await tablesWithText(database)).length === 0) return [];
      await createConversationArtifactStorage(database).interruptRequest(
        'request',
        'session',
        0,
        'interrupted',
      );
      // The open app can still continue a paused request; the next start ends it.
      if (outcome === 'paused') await launch(database);
      return tablesWithText(database);
    });
    const restarted = await open('ended', async database => {
      if ((await tablesWithText(database)).length === 0) return [];
      await launch(database);
      await createConversationArtifactStorage(
        database,
      ).interruptRecoveredRequests();
      return tablesWithText(database);
    });
    return {
      calls,
      deleted,
      outcome,
      left: stopped.length + restarted.length > 0,
    };
  };
  try {
    // The saved reports hold the AI result that a memory can be built on.
    await withSavedReports(
      async () => undefined,
      async ({ database }) => {
        await launch(database);
        await saveMemory(database, state);
        await database.execute(`VACUUM INTO '${file('seed')}'`);
      },
    );
    const { calls, outcome } = await run(0);
    const left: number[] = [];
    let deletions = 0;
    for (let position = 1; position <= calls; position++) {
      const result = await run(position);
      if (result.deleted) deletions += 1;
      if (result.left) left.push(position);
    }
    return { outcome, deletions, left };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
