import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  deleteMemory,
  launch,
  saveMemory,
  secret,
  tablesWithText,
  withdraw,
  type State,
} from './deletedMemoryText';
import {
  endings,
  placesWithText,
  textAfterLaunch,
  textAtEnd,
} from './endedRequestText';
import { withSavedReports } from './savedReportsOverOneRecord';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

/** Another memory, which the person keeps. */
export const kept = 'kept-memory';

/** Runs a product flow on `database` and returns how it ended. `typeLater`
 * receives how the person adds an instruction. */
export type Flow = (
  database: SqlDatabase,
  typeLater: (type: () => Promise<boolean | undefined>) => void,
) => Promise<string>;

/** A flow that repeats without end fails here instead of filling the disk. */
const mostCalls = 1000;

/** Delete the memory right before the k-th database call of a flow, for every
 * k, and with `afterwards` once after its last call. The deletion is the one of the memory list, and no product check is
 * skipped. `left` lists the calls after which text stayed on the device: at the
 * statement that recorded any end of the request, right after the deletion when
 * it paused, or once the app was killed during or after the flow and opened its
 * database again. `written` lists the text that a flow wrote after the deletion.
 * `outcomes` are the ends of the flows. `meanwhile` runs right after the
 * deletion, while the request still runs, and returns what it found. */
export async function textLeftByDeletionAt(
  state: State,
  flow: Flow,
  {
    typed = 'after the deletion',
    afterwards = true,
    meanwhile = async () => [],
  }: {
    typed?: 'after the deletion' | 'as soon as possible';
    afterwards?: boolean;
    meanwhile?: (database: SqlDatabase) => Promise<string[]>;
  } = {},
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
    const written: string[] = [];
    const left: string[] = [];
    await open('run', async guarded => {
      let type: (() => Promise<boolean | undefined>) | undefined;
      let done = false;
      let own = false;
      let places: string[] = [];
      const remove = async () => {
        // A withdrawn memory is no evidence any more, so both come at once.
        await withdraw(guarded, state);
        deleted = (await deleteMemory(guarded)) === true;
        if (!deleted) return;
        copyFileSync(file('run'), file('killed'));
        places = await placesWithText(guarded);
        const { rows } = await guarded.execute(
          "SELECT 1 FROM conversation_requests WHERE status = 'active'",
        );
        if (rows.length) left.push(...(await meanwhile(guarded)));
      };
      const note = (sql: string, parameters?: readonly unknown[]) => {
        if (
          deleted &&
          !own &&
          JSON.stringify(parameters ?? '').includes(secret)
        )
          written.push(`${position}: ${sql.replace(/\s+/g, ' ').slice(0, 60)}`);
      };
      const before = async () => {
        if (own) return;
        calls += 1;
        if (calls > mostCalls) throw new Error('The flow does not end.');
        own = true;
        try {
          if (calls === position) {
            await remove();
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
          note(sql, parameters);
          return guarded.execute(sql, parameters);
        },
        transaction: async work => {
          await before();
          return guarded.transaction(tx =>
            work({
              ...tx,
              execute: (sql, parameters) => {
                note(sql, parameters);
                return tx.execute(sql, parameters);
              },
            }),
          );
        },
      };
      aliasProtectedReadEpoch(guarded, database);
      outcome = await flow(database, value => {
        type = value;
      });
      if (position > calls) await remove();
      if (deleted)
        for (const place of await placesWithText(guarded))
          if (!places.includes(place)) written.push(`${position}: ${place}`);
    });
    if (calls > mostCalls) throw new Error('The flow does not end.');
    if (deleted) {
      const holds = async (name: string) =>
        (await open(name, tablesWithText)).length > 0;
      if (await holds('killed'))
        left.push(...(await open('killed', textAfterLaunch)));
      if (await holds('run')) {
        // A paused request already stopped. Only a new start would empty it.
        if (outcome === 'paused') left.push('paused');
        else
          for (const ending of Object.keys(endings)) {
            copyFileSync(file('run'), file('ended'));
            const text = await open('ended', database =>
              textAtEnd(database, ending),
            );
            left.push(...text.map(table => `${ending}: ${table}`));
          }
        left.push(...(await open('run', textAfterLaunch)));
      }
    }
    return { calls, deleted, outcome, left, written };
  };
  try {
    // The saved reports hold the AI result that a memory can be built on.
    await withSavedReports(
      async () => undefined,
      async ({ database }) => {
        await launch(database);
        await saveMemory(database, state);
        await saveMemory(database, 'built on a deleted record', kept, 'Other');
        await database.execute(`VACUUM INTO '${file('seed')}'`);
      },
    );
    const { calls, outcome } = await run(0);
    const left: string[] = [];
    const written: string[] = [];
    const outcomes = new Set<string>();
    let deletions = 0;
    for (let position = 1; position <= calls + Number(afterwards); position++) {
      const result = await run(position);
      if (result.deleted) deletions += 1;
      left.push(...result.left.map(where => `${position} ${where}`));
      written.push(...result.written);
      outcomes.add(result.outcome);
    }
    return { outcome, deletions, left, written, outcomes: [...outcomes] };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
