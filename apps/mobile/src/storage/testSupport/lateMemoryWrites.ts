import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  deleteMemory,
  launch,
  listed,
  saveMemory,
  states,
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

/** The deletion of the memory list. A withdrawn memory is no evidence any more,
 * so both come at once. */
const deleteByPerson = async (database: SqlDatabase, state: State) => {
  await withdraw(database, state);
  return (await deleteMemory(database)) === true;
};

/** The source of the memory goes, as in the cascade of a deleted recording. */
export const removeSourceOf = async (database: SqlDatabase, state: State) => {
  await new SqlCipherAgentMemoryStorage(database).markSourceRemoved(
    states[state].id,
  );
  return true;
};

/** The person deletes the memory that stayed in the list without its source. */
export const deleteListedMemory = async (database: SqlDatabase) => {
  expect(await listed(database)).toEqual(['memory']);
  expect(await deleteMemory(database)).toBe(true);
};

/** Delete the memory right before the k-th database call of a flow, for every
 * k. The deletion is the one of the memory list, and no product check is
 * skipped. `remove` can stand for another event at that call, and `onceStopped`
 * for what the person does once the request stopped. Returns two lists of calls:
 * `left`, after which text stayed on the device once the request stopped or the
 * app ended and started again, and `endless`, after which the flow made three
 * times the calls of the undisturbed one and had to be stopped. */
export async function textLeftByDeletionAt(
  state: State,
  flow: Flow,
  typed: 'after the deletion' | 'as soon as possible' = 'after the deletion',
  remove = deleteByPerson,
  onceStopped: (database: SqlDatabase) => Promise<unknown> = async () => {},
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
  const run = async (position: number, limit: number) => {
    let outcome = '';
    let endless = false;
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
        if (calls > limit) {
          endless = true;
          throw new Error('The flow does not end.');
        }
        own = true;
        try {
          if (calls === position) {
            deleted = await remove(guarded, state);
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
    if (!deleted) return { calls, deleted, outcome, endless, left: false };
    copyFileSync(file('run'), file('ended'));
    const stopped = await open('run', async database => {
      if ((await tablesWithText(database)).length === 0) return [];
      await createConversationArtifactStorage(database).interruptRequest(
        'request',
        'session',
        0,
        'interrupted',
      );
      await onceStopped(database);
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
      await onceStopped(database);
      return tablesWithText(database);
    });
    return {
      calls,
      deleted,
      outcome,
      endless,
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
    const { calls, outcome, endless: first } = await run(0, 5_000);
    expect(first).toBe(false);
    const endless: number[] = [];
    const left: number[] = [];
    let deletions = 0;
    for (let position = 1; position <= calls; position++) {
      const result = await run(position, calls * 3);
      if (result.deleted) deletions += 1;
      if (result.left) left.push(position);
      if (result.endless) endless.push(position);
    }
    return { outcome, deletions, left, endless };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
